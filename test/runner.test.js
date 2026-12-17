import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../src/git.js'
import { prepare, read, save } from '../src/store.js'
import { executeRun } from '../src/runner.js'

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(),'queue test '))
  t.after(() => fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const repo = join(root,'repo')
  git(root,'init','-b','dev',repo)
  git(repo,'config','user.name','Test')
  git(repo,'config','user.email','test@example.org')
  git(repo,'commit','--allow-empty','-m','base')
  git(root,'init','--bare','origin')
  git(repo,'remote','add','origin',join(root,'origin'))
  const run = prepare({repo,base:'dev',push:true,model:'fake',checks:[[process.execPath,'-e','process.exit(0)']],
    queues:[{name:'first',tasks:[{id:'a',prompt:'A'},{id:'b',prompt:'B',needs:['a']},{id:'c',prompt:'C'}]}]})
  const file = join(root,run.id + '.json')
  save(file,run)
  return {root,repo,run,file,start:opts => executeRun(root,run.id,opts)}
}

async function agent({task,role}) {
  if (role === 'review') return 'APPROVE'
  fs.writeFileSync(join(task.work,task.id),task.id)
  return 'done'
}

test('failed work stays isolated, retry brings it forward and pushes only the queue branch', async t => {
  const {start,file,repo,root} = fixture(t)
  await start({agent:async ctx => {
    const answer = await agent(ctx)
    if (ctx.task.id === 'a') throw Error('failure')
    return answer
  }})
  const q = read(file).queues[0]
  assert.deepEqual(q.tasks.map(t=>t.state),['needs_attention','pending','completed'])
  assert.equal(git(repo,'ls-tree','--name-only',q.branch),'c')
  await start({retry:{queue:0,id:'a'},agent:async ctx => {
    if (ctx.task.id === 'a') assert.ok(fs.existsSync(join(ctx.task.work,'a')))
    return agent(ctx)
  }})
  assert.equal(git(repo,'ls-tree','--name-only',q.branch),'a\nb\nc')
  assert.equal(git(repo,'rev-list','--count','dev'),'1')
  assert.equal(git(join(root,'origin'),'branch','--format=%(refname:short)'),q.branch)
})

test('resume pending commit without running the developer twice', async t => {
  const {start,repo,file} = fixture(t)
  await assert.rejects(start({agent,notify(run) {
    if (run.queues[0].tasks[0].intent) throw Error('power loss')
  }}), /power loss/)
  const q = read(file).queues[0]
  git(repo,'update-ref','refs/heads/'+q.branch,q.tasks[0].intent.commit,q.tip)
  const calls = []
  await start({agent:ctx => { calls.push(ctx.task.id); return agent(ctx) }})
  assert.ok(!calls.includes('a'))
  assert.equal(git(repo,'rev-list','--count',q.branch),'4')
})
