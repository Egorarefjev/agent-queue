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

export async function opencode({run, task, role, prompt, signal, save, sessionDecision}, command = [run.opencodeExecutable || process.env.AGENT_QUEUE_OPENCODE || 'opencode']) {
  const write = role === 'build' || role === 'fix'
  const session = write && task.session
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
  const env = {OPENCODE_CONFIG_CONTENT:JSON.stringify({permission})}
  const config = run.opencodeConfig || process.env.OPENCODE_CONFIG
  if (config) env.OPENCODE_CONFIG = config
  if (run.opencodeData) env.XDG_DATA_HOME = run.opencodeData
  const call = {role, model:run.model, contextLimit:run.contextLimit??null, started:Date.now(), tools:{}, tokens:{}, steps:0, samples:[]}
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
      signal, idle:run.idleTimeout, timeout:run.agentTimeout, input:prompt, env, windowsVerbatimArguments:invocation.windowsVerbatimArguments,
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
    const compactions=await inspectCompactions({work:task.work,session:call.session,command,env,signal,invocation:opencodeInvocation})
    if(compactions) { call.compactions=compactions;persist() }
  }
}
