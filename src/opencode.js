import { research } from './research.js'
import { execute } from './process.js'
import { inspectCompactions } from './compactions.js'
import { checkDiagnostics, diagnostic, recordJournal, toolJournal } from './journal.js'
import { recordStep } from './telemetry.js'

// Support the previous Windows launcher without enabling a shell for checks.
// OpenCode receives prompts through stdin, and arguments must be shell-safe.
export function opencodeInvocation(args, windows = process.platform === 'win32') {
  if (!windows || !/\.(cmd|bat)$/i.test(args[0])) return {args}
  if (args.some(arg=>!/^[\w.:/\\@=+\-]+$/.test(arg))) {
    throw Error('OpenCode .cmd launcher path or argument contains spaces or special characters; use a native executable')
  }
  return {args:['cmd.exe','/d','/v:off','/s','/c',args.join(' ')],windowsVerbatimArguments:true}
}

export async function opencode({run, task, role, prompt, signal, save, sessionDecision, reviewer, skills, instructions, background}, command = [run.opencodeExecutable || process.env.AGENT_QUEUE_OPENCODE || 'opencode']) {
  const write = role === 'build' || role === 'fix'
  const session = write ? task.session : role==='review' ? reviewer : null
  if (reviewer && (role!=='review' || reviewer===task.session ||
    !task.calls.some(c=>c.role==='review' && c.session===reviewer && c.success && c.model===run.model))) throw Error('Invalid reviewer session')
  const args = [...command, 'run', '--format', 'json', '--model', run.model,
    '--agent', write ? 'build' : 'plan']
  if (session) args.push('--session', session)
  // Use stdin for the task text so long prompts never become shell arguments.
  const permission = {
    '*':'deny', read:{'*':'allow','*.env':'deny','*.env.*':'deny','*.key':'deny','*.pem':'deny'},
    glob:'allow', grep:'allow', list:'allow', skill:'allow',
    edit:write ? {'*':'allow','*.env':'deny','*.env.*':'deny','.git':'deny','.git/**':'deny'} : 'deny',
    external_directory:'deny', bash:'deny',
  }
  const mcp=research(task.work,permission)
  const env = {OPENCODE_CONFIG_CONTENT:JSON.stringify({permission,mcp})}
  if(process.env.CONTEXT7_API_KEY) env.CONTEXT7_API_KEY=process.env.CONTEXT7_API_KEY
  const lookups=new Set()
  const config = run.opencodeConfig || process.env.OPENCODE_CONFIG
  if (config) env.OPENCODE_CONFIG = config
  if (run.opencodeData) env.XDG_DATA_HOME = run.opencodeData
  const call = {role, skills, incremental:!!reviewer, serena:!!mcp.serena, model:run.model, contextLimit:run.contextLimit??null, started:Date.now(), tools:{}, tokens:{}, steps:0, samples:[]}
  if (sessionDecision) call.sessionDecision = sessionDecision
  task.calls.push(call)
  let lastSavedAt = 0
  function persist() { lastSavedAt = Date.now(); save() }
  persist()
  let answer = ''
  const stderr=checkDiagnostics()
  try {
    const invocation = opencodeInvocation(args)
    const {code} = await execute(task.work, invocation.args, {
      signal, idle:run.idleTimeout, timeout:run.agentTimeout, input:instructions ? instructions+"\n"+prompt : prompt, env, windowsVerbatimArguments:invocation.windowsVerbatimArguments,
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
          recordJournal(call,{at:Date.now(),kind:'error',error:diagnostic(event.error?.data?.message??event.error?.name??event.message??'OpenCode reported an error',64000)})
          throw Error('OpenCode reported an error')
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
          const key = 'tool:' + tool
          call.tools[key] = (call.tools[key] || 0) + 1
          call.lastTool = {name:tool,at}
          if (tool==='edit'||tool==='write'||tool==='apply_patch') lookups.clear()
          if (['read','grep','glob','list','qdocs_lookup','serena_find_symbol','serena_find_referencing_symbols','serena_get_symbols_overview'].includes(tool) && part.state?.input) {
            const fingerprint=JSON.stringify([tool,part.state.input])
            if (lookups.has(fingerprint)) call.repeats=(call.repeats??0)+1
            if (lookups.size<500 && fingerprint.length<4096) lookups.add(fingerprint)
          }
          toolJournal(call,part,task.work,at)
          call.lastEvent = {kind:'tool_use',at}
          persist()
        } else if (event.type === 'step_finish') {
          if (++call.steps > 120) throw Error('Step limit exceeded')
          call.stepOpen = false
          recordStep(call,part,at)
          call.lastEvent = {kind:'step_finish',at}
          persist()
        } else if (['step_start','text','reasoning'].includes(event.type)) {
          call.lastEvent = {kind:event.type,at}
          if (event.type === 'step_start') call.stepOpen = true
          if (event.type !== 'reasoning' || at-lastSavedAt >= 2000) persist()
        }
      },
    })
    if (code !== 0 || !call.session || !answer.trim()) throw Error('Incomplete OpenCode response')
    call.success = true
    return answer.trim()
  } catch(error) {
    if(!signal?.aborted) {
      const output=stderr.full()
      if(output||!call.journal?.some(e=>e.kind==='error')) recordJournal(call,{at:Date.now(),kind:'error',error:[diagnostic(error.message,64000),output].filter(Boolean).join('\n')})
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
