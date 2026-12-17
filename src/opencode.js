import { execute } from './process.js'

// Support the previous Windows launcher without enabling a shell for checks.
// OpenCode receives prompts through stdin, and arguments must be shell-safe.
export function opencodeInvocation(args, windows = process.platform === 'win32') {
  if (!windows || !/\.(cmd|bat)$/i.test(args[0])) return {args}
  if (args.some(arg=>!/^[\w.:/\\@=+\-]+$/.test(arg))) {
    throw Error('OpenCode .cmd launcher path or argument contains spaces or special characters; use a native executable')
  }
  return {args:['cmd.exe','/d','/v:off','/s','/c',args.join(' ')],windowsVerbatimArguments:true}
}

export async function opencode({run, task, role, prompt, signal, save}, command = [run.opencodeExecutable || process.env.AGENT_QUEUE_OPENCODE || 'opencode']) {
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
  const call = {role, started:Date.now(), tools:{}, tokens:{}, steps:0}
  task.calls.push(call)
  save()
  let answer = ''
  try {
    const invocation = opencodeInvocation(args)
    const {code} = await execute(task.work, invocation.args, {
      signal, input:prompt, env, windowsVerbatimArguments:invocation.windowsVerbatimArguments,
      line(line) {
        if (!line.trim()) return
        const event = JSON.parse(line)
        if (event.type === 'error') throw Error('OpenCode reported an error')
        const part = event.part || {}
        const id = event.sessionID || part.sessionID
        if (id && !call.session) {
          if (session ? id !== session : run.queues.some(q => q.tasks.some(t => t.calls.some(c => c.session === id)))) {
            throw Error('Unexpected OpenCode session')
          }
          call.session = id
          if (write) task.session = id
          save()
        }
        if (id && id !== call.session) throw Error('Session changed')
        if (event.type === 'text') answer += part.text || ''
        if (event.type === 'tool_use') {
          const key = 'tool:' + part.tool
          call.tools[key] = (call.tools[key] || 0) + 1
        }
        if (event.type === 'step_finish') {
          if (++call.steps > 120) throw Error('Step limit exceeded')
          const tokens = part.tokens || {}
          for (const [k,v] of Object.entries({...tokens, cacheRead:tokens.cache?.read, cacheWrite:tokens.cache?.write})) {
            if (typeof v === 'number') call.tokens[k] = (call.tokens[k] || 0) + v
          }
          save()
        }
      },
    })
    if (code !== 0 || !call.session || !answer.trim()) throw Error('Incomplete OpenCode response')
    return answer.trim()
  } finally {
    call.ms = Date.now() - call.started
    save()
  }
}
