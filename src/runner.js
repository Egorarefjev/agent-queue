import { validateFormat } from './format.js'
import { acquireRunLock } from './run-lock.js'
import { join } from 'node:path'
import { schedule } from './scheduler.js'
import { initialize, workspace, publish, sync } from './git.js'
import { develop } from './workflow.js'
import { execute } from './process.js'
import { diagnostic } from './journal.js'
import { writeRunReport } from './report.js'
import { startPhase, finishPhase, recoverPhase } from './telemetry.js'
import { read, save as write } from './store.js'

export async function executeRun(root, id, {signal = new AbortController().signal, retry, agent, notify, format} = {}) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run ID')
  const file = join(root, id + '.json')
  const release = await acquireRunLock(root)
  try {
    const run = read(file)
    const save = () => { run.updatedAt = Date.now(); write(file,run); notify?.(run) }
    const report = () => {
      try {run.reportPath=writeRunReport(root,run);delete run.reportError}
      catch(error) {run.reportError=String(error.message).slice(0,200)}
      save()
    }
    if(format!==undefined) {run.format=validateFormat(format);save()}
    for(const [i,cmd] of (run.preflight??[]).entries()) {
      signal.throwIfAborted()
      let result
      try {result=await execute(run.repo,cmd,{signal,timeout:60000})}
      catch(error) {signal.throwIfAborted();throw Error('Preflight '+(i+1)+' failed: '+diagnostic(error.message))}
      if(result.code!==0) throw Error('Preflight '+(i+1)+' failed: '+diagnostic(result.output))
    }
    for (const [i,queue] of run.queues.entries()) {
      signal.throwIfAborted()
      const previous = run.queues[i-1]
      if (run.chain && previous && schedule(previous.tasks).status !== 'completed') break
      initialize(run, queue, run.chain && previous ? previous.branch : run.base, save)
      const verifyExisting=new Set()
      for (const task of queue.tasks) {
        if (task.intent) {publish(run,queue,task,null,save);report()}
        // Old runs may have stopped only because a valid approval included prose.
        // On explicit retry of a review failure, re-run every check and review
        // the existing work before asking a developer to change anything.
        if(retry?.queue===i&&retry.id===task.id&&task.state==='needs_attention'&&task.phase==='review'&&
          ['Ambiguous review verdict','No progress or repeated changes','Fix budget exhausted'].includes(task.error)) verifyExisting.add(task)
        if(retry?.queue===i&&retry.id===task.id&&task.state==='needs_attention'&&
          task.phase?.startsWith('format')&&['Formatting failed; inspect the format step','No progress or repeated changes','Fix budget exhausted'].includes(task.error)) verifyExisting.add(task)
        if (task.state === 'running' || (retry?.queue === i && retry.id === task.id && task.state !== 'completed')) {
          recoverPhase(task)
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
        task.started = Date.now()
        startPhase(task,'prepare',task.started)
        delete task.finished
        save()
        let tree
        try {
          workspace(root,run,queue,task,save)
          tree = await develop({run,task,queue,signal,save,verifyExisting:verifyExisting.has(task)}, agent)
          signal.throwIfAborted()
        } catch (error) {
          task.finished = Date.now()
          finishPhase(task,task.finished)
          if (signal.aborted && signal.reason !== 'skip') { report(); throw signal.reason }
          task.state = signal.aborted ? 'deferred' : 'needs_attention'
          task.error = signal.aborted ? 'Deferred' : (error instanceof SyntaxError ? 'Invalid event data' : String(error.message).split('\n')[0].slice(0,200))
          report()
          if (signal.aborted) return {skipped:true}
          continue
        }
        task.finished = Date.now()
        finishPhase(task,task.finished)
        initialize(run,queue,run.base,save)
        publish(run,queue,task,tree,save)
        report()
        await sync(run,queue,save)
      }
      await sync(run,queue,save)
    }
    report()
    return {run}
  } finally {
    await release()
  }
}
