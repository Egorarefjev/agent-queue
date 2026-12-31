import { createHash } from 'node:crypto'
import { inlineConfig, roleConfig } from './opencode-role.js'
import { execute } from './process.js'
import { inspectCompactions } from './compactions.js'
import { redact, validateTemplate, protectedPath } from './sensitive.js'
import { globSync, lstatSync, readFileSync } from 'node:fs'
import { join as resolveFile } from 'node:path'
import { checkDiagnostics, diagnostic, recordJournal, toolJournal } from './journal.js'
import { recordStep, recordEditProgress } from './telemetry.js'

// Support the previous Windows launcher without enabling a shell for checks.
// OpenCode receives prompts through stdin, and arguments must be shell-safe.
export function opencodeInvocation(args, windows = process.platform === 'win32') {
  if (!windows || !/\.(cmd|bat)$/i.test(args[0])) return {args}
  if (args.some(arg=>!/^[\w.:/\\@=+\-]+$/.test(arg))) {
    throw Error('OpenCode .cmd launcher path or argument contains spaces or special characters; use a native executable')
  }
  return {args:['cmd.exe','/d','/v:off','/s','/c',args.join(' ')],windowsVerbatimArguments:true}
}

const cliVersions = new Map()

// V2 normally shares a background service. QAgent needs a private process so
// role-specific permissions, provider configuration and cancellation stay local.
async function detectCli(command, work, signal) {
  const key=JSON.stringify(command)
  let version=cliVersions.get(key)
  if(version===undefined) {
    const invocation=opencodeInvocation([...command,'--version'])
    const {code,stdout}=await execute(work,invocation.args,{
      signal,timeout:15000,idle:15000,stdoutLimit:4096,
      windowsVerbatimArguments:invocation.windowsVerbatimArguments,
    })
    const match=stdout.trim().match(/^(?:opencode\s+)?v?((\d+)\.\d+\.\d+(?:[-+][\w.-]+)?)$/i)
    if(code!==0||!match) throw Error('Cannot determine OpenCode CLI version')
    const major=Number(match[2])
    if(major!==1&&major!==2) throw Error('Unsupported OpenCode CLI major version: '+major)
    version=match[1]
    cliVersions.set(key,version)
  }
  return {version,command:version.startsWith('2.') ? [...command,'--standalone'] : command}
}

export async function opencodeCommand(command, work, signal) {
  return (await detectCli(command,work,signal)).command
}

const cudaOOM=/cudaMemGetInfo:\s*out of memory|CUDA(?: error)?[: ]+out of memory|cudaErrorMemoryAllocation/i
function providerError(message) {
  const error=Error(diagnostic(message,Infinity))
  if(cudaOOM.test(message)) error.code='CUDA_OOM'
  else if(/context[_ ](?:length[_ ]exceeded|overflow|window exceeded)|maximum context length|prompt (?:is )?too long|too many input tokens|ContextOverflowError/i.test(message)) error.code='CONTEXT_OVERFLOW'
  else if(/session.*(?:not found|does not exist)|(?:unknown|missing) session/i.test(message)) error.code='SESSION_MISSING'
  else if(/ECONNRESET|EPIPE|socket hang up|temporarily unavailable/i.test(message)) error.code='TRANSIENT'
  return error
}

export async function opencode({run, task, role, prompt, fork, signal, save, sessionDecision, reviewer, reviewMode, skills, instructions, background}, command) {
  // Check working bytes before granting a CLI session access, including on resume.
  for(const file of globSync('**/.env.example',{cwd:task.work,exclude:['.git/**','node_modules/**','**/node_modules/**']})) {
    const path=resolveFile(task.work,file)
    if(protectedPath(file) || !lstatSync(path).isFile()) throw Error('Blocked template path: '+file)
    validateTemplate(file,readFileSync(path,'utf8'))
  }
  const cli=command ? {command} : await detectCli(
    [run.opencodeExecutable || process.env.AGENT_QUEUE_OPENCODE || 'opencode'],task.work,signal)
  command=cli.command
  const v2=command.includes('--standalone')
  const {agent,permission,mcp,policies,sharedPlan,write}=roleConfig(task.work,role,v2,cli.version)
  const session = write ? task.session : role==='review' ? reviewer : null
  if (reviewer && (role!=='review' || reviewer===task.session ||
    !task.calls.some(c=>c.role==='review' && c.session===reviewer && c.success && c.model===run.model))) throw Error('Invalid reviewer session')
  const args = [...command, 'run', '--format', 'json', '--model', run.model,
    '--agent', agent]
  const parent=task.calls.at(-1)
  const inherit=fork && v2 && role==='build' && !session &&
    parent?.role==='plan' && parent.success && parent.model===run.model &&
    parent.session===fork.session && /^ses_[A-Za-z0-9_-]{1,128}$/.test(fork.session)
  if (session) args.push('--session', session)
  else if(inherit) {
    args.push('--session',fork.session,'--fork')
    prompt=fork.prompt
  }
  if(sharedPlan) prompt='Planning only. File changes are disabled for this turn. Do not call edit, write or worktree tools.\n'+prompt
  const env = {OPENCODE_CONFIG_CONTENT:inlineConfig({permission,mcp,policies},process.env.OPENCODE_CONFIG_CONTENT)}
  if(process.env.OPENCODE_CONFIG_DIR) env.OPENCODE_CONFIG_DIR=process.env.OPENCODE_CONFIG_DIR
  if(process.env.CONTEXT7_API_KEY) env.CONTEXT7_API_KEY=process.env.CONTEXT7_API_KEY
  const lookups=new Set()
  const config = run.opencodeConfig || process.env.OPENCODE_CONFIG
  if (config) env.OPENCODE_CONFIG = config
  if (run.opencodeData) env.XDG_DATA_HOME = run.opencodeData
  const call = {role, skills, incremental:reviewMode?.focused??!!reviewer, serena:false, model:run.model, contextLimit:run.contextLimit??null, started:Date.now(), tools:{}, tokens:{}, steps:0, samples:[]}
  if (sessionDecision) call.sessionDecision = sessionDecision
  if(reviewMode) recordJournal(call,{kind:'review_mode',at:call.started,name:reviewMode.name})
  if(inherit) {
    call.forkedFrom=fork.session
    recordJournal(call,{kind:'fork',at:call.started,name:'Создаём отдельную сессию разработки из истории планировщика (Fork)'})
  }
  task.calls.push(call)
  let lastSavedAt = 0
  function persist() { lastSavedAt = Date.now(); save() }
  persist()
  let answer = '', stalledSteps=0, truncated=false
  const continued=[]
  const toolsSeen=new Set()
  let repeatedSince, usedTool=false, progressed=false
  const stderr=checkDiagnostics(run.contextLimit)
  try {
    const invocation = opencodeInvocation(args)
    const {code} = await execute(task.work, invocation.args, {
      signal, idle:run.idleTimeout, timeout:run.agentTimeout, input:redact(instructions ? instructions+"\n"+prompt : prompt), env, windowsVerbatimArguments:invocation.windowsVerbatimArguments,
      stderrLine:line=>stderr.add(line),
      activity() {
        const now = Date.now()
        call.lastOutputAt = now
        // Track the notification clock separately from the activity clock.
        if (now-lastSavedAt >= 2000) persist()
      },
      line(line) {
        if (!line.trim()) return
        const event = JSON.parse(line)
        if (event.type === 'error') {
          const message=event.error?.data?.message??event.error?.message??event.message??event.error?.name??'OpenCode reported an error'
          const body=event.error?.data?.responseBody??event.error?.responseBody
          const error=providerError(cudaOOM.test(JSON.stringify(body))?'CUDA: out of memory':String(message))
          if(event.error?.name==='ContextOverflowError') error.code='CONTEXT_OVERFLOW'
          throw error
        }
        const part = event.part || {}
        const id = event.sessionID || part.sessionID
        if (id && !call.session) {
          if (session ? id !== session : run.queues.some(q => q.tasks.some(t => t.calls.some(c => c.session === id)))) {
            throw Error('Unexpected OpenCode session')
          }
          call.session = id
          if (write) task.session = id
          persist()
        }
        if (id && id !== call.session) throw Error('Session changed')
        if (event.type === 'text') answer += part.text || ''
        const at = Date.now()
        call.lastOutputAt = at
        if (event.type === 'tool_use') {
          const tool = typeof part.tool === 'string' ? part.tool.slice(0,80) : 'unknown'
          if(/^q?serena_/.test(tool) && part.state?.status==='completed') call.serena=true
          usedTool=true
          const state=part.state??{}
          // Varying a failed request or a search returning the same result
          // is not progress. Keep only digests, never the returned source.
          const edit=['edit','write','patch','apply_patch','multiedit','qfiles_delete','qfiles_move'].includes(tool)
          if(state.status!=='error' && !state.error) {
            const evidence=edit ? state.input : state.output??state.input
            const fingerprint=createHash('sha256').update(JSON.stringify([tool,evidence])).digest('hex')
            if(!toolsSeen.has(fingerprint)) {
              toolsSeen.add(fingerprint)
              progressed=true
            }
          }
          const key = 'tool:' + tool
          call.tools[key] = (call.tools[key] || 0) + 1
          call.lastTool = {name:tool,at}
          if (edit) lookups.clear()
          if (['read','grep','glob','list','qdocs_lookup','serena_find_symbol','serena_find_referencing_symbols','serena_get_symbols_overview'].includes(tool.replace(/^qserena_/,'serena_')) && part.state?.input) {
            const fingerprint=JSON.stringify([tool,part.state.input])
            if (lookups.has(fingerprint)) call.repeats=(call.repeats??0)+1
            if (lookups.size<500 && fingerprint.length<4096) lookups.add(fingerprint)
          }
          recordEditProgress(call,part,at)
          toolJournal(call,part,task.work,at)
          call.lastEvent = {kind:'tool_use',at}
          persist()
        } else if (event.type === 'step_finish') {
          call.steps++
          if(progressed) {
            stalledSteps=0
            repeatedSince=undefined
          } else {
            if(usedTool) repeatedSince??=at
            stalledSteps++
          }
          const stalled=(usedTool&&!progressed && at-repeatedSince>=run.idleTimeout) ||
            (!run.agentTimeout && stalledSteps>=120 && part.reason!=='stop')
          usedTool=progressed=false
          // V2 emits length before its automatic continuation. Never accept
          // a truncated final reply, but let the CLI finish its own recovery.
          if(part.reason==='length') {
            truncated=true
            // V2 continues prose rather than restating it. Preserve findings
            // and plans; developer CHECK requests still use the final step.
            if(!write && answer.trim()) continued.push(answer.trim())
          }
          else if(part.reason==='stop') truncated=false
          call.stepOpen = false
          recordStep(call,part,at)
          call.lastEvent = {kind:'step_finish',at}
          persist()
          if(stalled && call.denied) throw Error(call.denied)
          if(stalled) throw Object.assign(Error('Repeated steps without new tool activity'),{code:'TOOL_LOOP'})
        } else if (['step_start','text','reasoning'].includes(event.type)) {
          call.lastEvent = {kind:event.type,at}
          if (event.type === 'step_start') {call.stepOpen = true;call.stepStartedAt=at;answer=''}
          if (event.type !== 'reasoning' || at-lastSavedAt >= 2000) persist()
        }
      },
    })
    if(truncated) throw Error('OpenCode response stopped at the output limit')
    if (code !== 0 || !call.session || call.stepOpen || !answer.trim()) {
      throw providerError(stderr.full() || 'Incomplete OpenCode response')
    }
    const response=[...continued,answer.trim()].join('\n')
    if(role==='review' && /<atem:function_calls\b/i.test(response)) {
      throw Object.assign(Error('OpenCode returned textual <atem:function_calls> during review. No verdict accepted. Check provider tool-call parsing and chat template.'),{code:'TEXT_TOOL_CALL'})
    }
    call.success = true
    return redact(response)
  } catch(error) {
    if(!signal?.aborted) {
      const output=stderr.full()
      const message=error instanceof SyntaxError?'Invalid event data':diagnostic(error.message,Infinity)
      recordJournal(call,{at:Date.now(),kind:'error',error:output&&output!==message?message+'\n'+output:message})
    }
    if(inherit && !signal?.aborted && (['SESSION_MISSING','CONTEXT_OVERFLOW'].includes(error.code) ||
        (!call.session && /--fork|session.*(?:not found|does not exist)/i.test(stderr.full())))) {
      recordJournal(call,{kind:'recovery',at:Date.now(),name:'История планирования недоступна или не помещается. Продолжаем с текстом задачи и плана'})
      throw Object.assign(Error(error.message,{cause:error}),{code:'FORK_UNAVAILABLE'})
    }
    throw error
  } finally {
    call.finished = Date.now()
    call.ms = call.finished - call.started
    persist()
    const collect = async () => {
      const start=Date.now()
      const compactions=await inspectCompactions({work:task.work,session:call.session,command,env,signal,invocation:opencodeInvocation})
      call.exportMs=Date.now()-start
      if(compactions) call.compactions=compactions
    }
    if(background) background(collect)
    else {await collect();persist()}
  }
}
