import { execute } from './process.js'

export async function opencode({run, task, role, prompt, signal, save}, command = [process.env.AGENT_QUEUE_OPENCODE || 'opencode']) {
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
  const call = {role, started:Date.now(), tools:{}, tokens:{}, steps:0}
  task.calls.push(call)
  save()
  let answer = ''
  try {
    const {code} = await execute(task.work, args, {
      signal, input:prompt, env:{OPENCODE_CONFIG_CONTENT:JSON.stringify({permission})},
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
