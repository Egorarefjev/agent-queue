import { homedir } from 'node:os'
import { join } from 'node:path'
import { executeRun } from './runner.js'
import { read, save, prepare } from './store.js'

const root = join(homedir(), '.agent-queue')
const [action, input, queue, id] = process.argv.slice(2)
if (!['run','resume','retry'].includes(action) || !input) {
  throw Error('Use run config.json | resume RUN_ID | retry RUN_ID QUEUE_NUMBER TASK_ID')
}
const run = action === 'run' ? prepare(read(input)) : null
if (run) save(join(root,run.id + '.json'),run)
console.log('Run',run?.id ?? input)
const controller = new AbortController()
process.once('SIGINT', () => controller.abort())
let last
const {run:result} = await executeRun(root, run?.id ?? input, {
  signal: controller.signal,
  retry: action === 'retry' ? {queue:Number(queue)-1,id} : undefined,
  notify(state) {
    const status = state.queues.flatMap(q => q.tasks.map(t => [q.name,t.id,t.state,t.phase,t.error].join(' '))).join('\n')
    if (last !== status) console.log(last = status)
  },
})
if (result.queues.some(q => q.pushError || q.tasks.some(t => t.state !== 'completed'))) process.exitCode = 1
