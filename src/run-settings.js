import fs from 'node:fs'
import { join } from 'node:path'
import { read, save, prepareSettings } from './store.js'

const editable = ['instructions','planPrompt','buildPrompt','fixPrompt','reviewPrompt','model','contextLimit','fixContextThreshold','maxFixAttempts','idleTimeout','commandTimeout','agentTimeout','polystrataPort','checks','format','eslintFix','plan','push','setup','preflight']

function paths(root,id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run ID')
  return {run:join(root,id+'.json'), settings:join(root,id+'.settings.json')}
}
function overrides(root,id) {
  const file=paths(root,id).settings
  return fs.existsSync(file)?read(file):{}
}

// The runner exclusively owns the progress file. The editor exclusively owns
// overrides; atomic replacement of either file cannot erase the other's work.
export function queueSettings(run, queue) {
  return queue.settings ?? run
}

export function effectiveSettings(root,run,queue) {
  const base=queueSettings(run,queue)
  return {...base,...overrides(root,run.id)[queue.branch]}
}

export function runView(root,run) {
  const changes=overrides(root,run.id)
  return {...run,queues:run.queues.map(q=>{
    const base=queueSettings(run,q)
    // Legacy configurations are flat; don't copy the run's progress into settings.
    const {queues,id,chain,createdAt,reportDirectory,updatedAt,reportPath,reportError,...settings}=base
    return {...q,settings:{...settings,...changes[q.branch]}}
  })}
}

export function updateRunSettings(root,id,index,patch) {
  const files=paths(root,id)
  const run=read(files.run), queue=run.queues[index]
  if (!queue || !Number.isInteger(index)) throw Error('Invalid queue')
  if (!patch || typeof patch!=='object' || Array.isArray(patch) || Object.keys(patch).some(k=>!editable.includes(k))) throw Error('Immutable run settings')
  const current=effectiveSettings(root,run,queue)
  const config={...current,...patch,contextLimit:Object.hasOwn(patch,'contextLimit')?patch.contextLimit:
    (Object.hasOwn(current,'explicitContext')?current.explicitContext:current.contextLimit)}
  const validated=prepareSettings(config)
  // Null encodes an inferred/unknown limit across JSON serialization.
  const all=overrides(root,id)
  const next={...all[queue.branch]}
  for(const key of Object.keys(patch)) next[key]=validated[key]??null
  if(Object.hasOwn(patch,'contextLimit')||Object.hasOwn(patch,'model')) {
    next.contextLimit=validated.contextLimit??null
    next.explicitContext=validated.explicitContext??null
  }
  all[queue.branch]=next
  save(files.settings,all)
  return runView(root,read(files.run))
}

export function removeRunSettings(root,id) {
  fs.rmSync(paths(root,id).settings,{force:true})
}
