import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { git, workspace } from '../src/git.js'
import { prepare, defaultWorkDirectory } from '../src/store.js'

test('worktrees live in the configured ignored directory, and paused work stays at its saved path', t=>{
  const root = fs.mkdtempSync(path.join(tmpdir(),'queue-workspaces-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const repo = path.join(root,'repo'), application = path.join(root,'application')
  for (const dir of [repo,application]) {
    git(root,'init','-b','dev',dir)
    git(dir,'config','user.name','Test')
    git(dir,'config','user.email','test@example.org')
    if (dir===application) {
      fs.copyFileSync(new URL('../.gitignore',import.meta.url),path.join(dir,'.gitignore'))
      git(dir,'add','.gitignore')
    }
    git(dir,'commit','--allow-empty','-m','base')
  }
  assert.equal(path.basename(defaultWorkDirectory),'worktrees')
  const workDirectory = path.join(application,'worktrees')
  const config = {repo,base:'dev',model:'fake',checks:[['npm','test']],
    queues:[{name:'first',tasks:[{id:'a',prompt:'A'}]}]}
  assert.throws(()=>prepare({...config,workDirectory:'relative'}),/absolute path/)
  assert.equal(prepare(config).workDirectory, defaultWorkDirectory)
  const run = prepare({...config,workDirectory})
  assert.equal(run.workDirectory,workDirectory)
  const queue = run.queues[0], task = queue.tasks[0]
  queue.tip = git(repo,'rev-parse','HEAD')
  workspace(root,run,queue,task,()=>{})
  assert.equal(path.dirname(task.work),workDirectory)
  fs.writeFileSync(path.join(task.work,'change.js'),'// pending edit')
  assert.equal(git(application,'status','--porcelain','--untracked-files=all'),'')
  const savedWork = task.work
  workspace(root,{...run,workDirectory:path.join(root,'other')},queue,task,()=>{})
  assert.equal(task.work,savedWork)
  assert.ok(fs.existsSync(path.join(task.work,'change.js')))
  const legacyTask = {id:'legacy'}
  workspace(root,config,queue,legacyTask,()=>{})
  assert.equal(path.dirname(legacyTask.work),path.join(root,'work'))
})
