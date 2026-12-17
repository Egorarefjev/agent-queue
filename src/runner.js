import fs from 'node:fs'
import { join } from 'node:path'
import { schedule } from './scheduler.js'
import { initialize, workspace, publish, sync } from './git.js'
import { develop } from './workflow.js'
import { read, save as write } from './store.js'

export async function executeRun(root, id, {signal = new AbortController().signal, retry, agent, notify} = {}) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run ID')
  const file = join(root, id + '.json')
  const lock = join(root, 'active.lock')
  const owner = join(root, process.pid + '.pid')
  fs.writeFileSync(owner, String(process.pid))
  try {
    try { fs.linkSync(owner, lock) }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      const pid = Number(fs.readFileSync(lock,'utf8'))
      try { process.kill(pid, 0) } catch (e) {
        if (e.code !== 'ESRCH') throw e
        fs.unlinkSync(lock)
        fs.linkSync(owner, lock)
        return await start()
      }
      throw Error('Another run is active')
    }
    return await start()
  } finally { fs.rmSync(owner,{force:true}) }

  async function start() {
    try {
      const run = read(file)
      const save = () => { write(file,run); notify?.(run) }
      for (const [i,queue] of run.queues.entries()) {
        signal.throwIfAborted()
        const previous = run.queues[i-1]
        if (run.chain && previous && schedule(previous.tasks).status !== 'completed') break
        initialize(run, queue, run.chain && previous ? previous.branch : run.base, save)
        for (const task of queue.tasks) {
          if (task.intent) publish(run,queue,task,null,save)
          if (task.state === 'running' || (retry?.queue === i && retry.id === task.id && task.state !== 'completed')) {
            task.state = 'pending'
            delete task.error
            if (retry?.fresh) task.session = null
          }
        }
        save()
        while (schedule(queue.tasks).status === 'ready') {
          signal.throwIfAborted()
          const next = schedule(queue.tasks)
          const task = queue.tasks.find(t => t.id === next.id)
          task.state = 'running'
          task.phase = 'prepare'
          task.started = Date.now()
          delete task.finished
          save()
          let tree
          try {
            workspace(root,run,queue,task,save)
            tree = await develop({run,task,queue,signal,save}, agent)
            signal.throwIfAborted()
          } catch (error) {
            if (signal.aborted && signal.reason !== 'skip') throw signal.reason
            task.state = signal.aborted ? 'deferred' : 'needs_attention'
            task.error = signal.aborted ? 'Deferred' : (error instanceof SyntaxError ? 'Invalid event data' : String(error.message).split('\n')[0].slice(0,200))
            task.finished = Date.now()
            save()
            if (signal.aborted) return {skipped:true}
            continue
          }
          task.finished = Date.now()
          initialize(run,queue,run.base,save)
          publish(run,queue,task,tree,save)
          await sync(run,queue,save)
        }
        await sync(run,queue,save)
      }
      return {run}
    } finally { fs.unlinkSync(lock) }
  }
}
