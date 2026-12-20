import { realpathSync } from 'node:fs'
import { effectiveSettings, queueSettings, runView, updateRunSettings } from './run-settings.js'
import { acquireRunLock } from './run-lock.js'
import { join } from 'node:path'
import { schedule } from './scheduler.js'
import { git, initialize, workspace, publish, sync } from './git.js'
import { develop } from './workflow.js'
import { execute } from './process.js'
import { checkDiagnostics, diagnostic } from './journal.js'
import { writeRunReport, reportStartedAt } from './report.js'
import { startPhase, finishPhase, recoverPhase } from './telemetry.js'
import { read, save as write } from './store.js'

function updateReport(root,run,save) {
  try {run.reportPath=writeRunReport(runView(root,run));delete run.reportError}
  catch(error) {run.reportError=diagnostic(error.message,1000)}
  save()
}

export async function pushQueue(root,id,index) {
  if(!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run ID')
  const release=await acquireRunLock(root)
  try {
    const file=join(root,id+'.json'),run=read(file),queue=run.queues[index]
    if(!Number.isInteger(index)||!queue) throw Error('Invalid queue')
    const settings=effectiveSettings(root,run,queue)
    if(!queue.branch.startsWith('queue/')||!queue.tip||queue.tip===queue.initial||
      !queue.tasks.some(t=>t.state==='completed'&&t.commit===queue.tip)) throw Error('No verified commits to push')
    if(git(settings.repo,'rev-parse','--verify','refs/heads/'+queue.branch)!==queue.tip) throw Error('Queue branch changed externally')
    run.createdAt??=reportStartedAt(run)
    const save=()=>{run.updatedAt=Date.now();write(file,run)}
    await sync(settings,queue,save,{manual:true})
    updateReport(root,run,save)
    return runView(root,run)
  } finally {await release()}
}

const repoIdentity=repo=>{const resolved=realpathSync.native(repo);return process.platform==='win32'?resolved.toLowerCase():resolved}

export async function executeRun(root, id, {signal = new AbortController().signal, retry, agent, notify, format} = {}) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run ID')
  const file = join(root, id + '.json')
  const release = await acquireRunLock(root)
  let report
  let pending=Promise.resolve()
  const background=collect=>{pending=pending.then(collect).catch(()=>{})}
  try {
    const run = read(file)
    run.createdAt??=reportStartedAt(run)
    const save = () => { run.updatedAt = Date.now(); write(file,run); notify?.(runView(root,run)) }
    report = () => updateReport(root,run,save)
    if(format!==undefined) for (const i of run.queues.keys()) updateRunSettings(root,id,i,{format})
    for (const [i,queue] of run.queues.entries()) {
      signal.throwIfAborted()
      const previous = run.queues[i-1]
      if (run.chain && previous && schedule(previous.tasks).status !== 'completed') break
      const settings = () => ({...run,...effectiveSettings(root,run,queue),queues:run.queues})
      const options = settings()
      delete queue.preflightError
      for(const [j,cmd] of (options.preflight??[]).entries()) {
        signal.throwIfAborted()
        let result
        const capture=checkDiagnostics()
        try {result=await execute(options.repo,cmd,{signal,idle:options.idleTimeout,timeout:options.commandTimeout||60000,outputLine:line=>capture.add(line)})}
        catch(error) {signal.throwIfAborted();queue.preflightError='Preflight '+(j+1)+' failed: '+[diagnostic(error.message,64000),capture.full()].filter(Boolean).join('\n');throw Error(queue.preflightError)}
        if(result.code!==0) {queue.preflightError='Preflight '+(j+1)+' failed: '+capture.full(result.output);throw Error(queue.preflightError)}
      }
      const predecessor = previous && queueSettings(run,previous)
      const sameRepo = run.chain && predecessor && predecessor.base===options.base &&
        repoIdentity(predecessor.repo)===repoIdentity(options.repo)
      initialize(options, queue, sameRepo ? previous.branch : options.base, save)
      const verifyExisting=new Set()
      for (const task of queue.tasks) {
        if (task.intent) {publish(settings(),queue,task,null,save);report()}
        // Old runs may have stopped only because a valid approval included prose.
        // On explicit retry of a review failure, re-run every check and review
        // the existing work before asking a developer to change anything.
        if(retry?.queue===i&&retry.id===task.id&&task.state==='needs_attention'&&task.phase==='review'&&
          ['Ambiguous review verdict','No progress or repeated changes','Fix budget exhausted'].includes(task.error)) verifyExisting.add(task)
        if(retry?.queue===i&&retry.id===task.id&&task.state==='needs_attention'&&
          task.phase?.startsWith('format')&&['Formatting failed; inspect the format step','No progress or repeated changes','Fix budget exhausted'].includes(task.error)) verifyExisting.add(task)
        if(retry?.queue===i&&retry.id===task.id&&task.error==='Fix budget exhausted') {
          verifyExisting.add(task)
          // Older releases didn't count attempts; infer the exhausted original budget.
          task.fixAttempts??=queueSettings(run,queue).maxFixAttempts??3
        }
        if(task.state==='running'&&task.fixAttempts) verifyExisting.add(task)
        if (task.state === 'running' || (retry?.queue === i && retry.id === task.id && task.state !== 'completed')) {
          recoverPhase(task)
          task.state = 'pending'
          if(task.error) {
            (task.failures??=[]).push({at:task.finished,phase:task.phase,error:task.errorDetail??task.error})
            if(task.failures.length>20)task.failures.shift()
          }
          delete task.error
          delete task.errorDetail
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
          workspace(root,settings(),queue,task,save)
          tree = await develop({background,run:settings(),refresh:settings,task,queue,signal,save,verifyExisting:verifyExisting.has(task)}, agent)
          signal.throwIfAborted()
        } catch (error) {
          task.finished = Date.now()
          finishPhase(task,task.finished)
          if (signal.aborted && signal.reason !== 'skip') { throw signal.reason }
          task.state = signal.aborted ? 'deferred' : 'needs_attention'
          task.error = signal.aborted ? 'Deferred' : (error instanceof SyntaxError ? 'Invalid event data' : diagnostic(String(error.message).split('\n')[0],200))
          if (!signal.aborted) task.errorDetail=diagnostic(error instanceof SyntaxError?'Invalid event data':error.message,64000)
          report()
          if (signal.aborted) return {skipped:true}
          continue
        }
        task.finished = Date.now()
        finishPhase(task,task.finished)
        initialize(settings(),queue,options.base,save)
        publish(settings(),queue,task,tree,save)
        report()
        await sync(settings(),queue,save)
      }
      await sync(settings(),queue,save)
    }
    await pending
    report()
    return {run:runView(root,run)}
  } catch(error) {
    report?.()
    throw error
  } finally {
    await pending
    await release()
  }
}
