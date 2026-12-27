import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../src/git.js'
import { prepare, read, save } from '../src/store.js'
import { executeRun, pushQueue } from '../src/runner.js'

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
  const run = prepare({repo,base:'dev',push:true,reportDirectory:join(root,'reports'),model:'fake',workDirectory:join(root,'work'),checks:[[process.execPath,'-e','process.exit(0)']],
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

test('skip during development resumes with the independent task', async t => {
  const {start,file} = fixture(t)
  const controller = new AbortController()
  const result = await start({signal:controller.signal,agent:async ctx => {
    controller.abort('skip')
    ctx.signal.throwIfAborted()
  }})
  assert.equal(result.skipped,true)
  await start({agent})
  assert.deepEqual(read(file).queues[0].tasks.map(t=>t.state),['deferred','pending','completed'])
})

test('requested checks and review corrections stay within the same task', async t => {
  const {start,file} = fixture(t)
  const data = read(file)
  data.queues[0].tasks.length = 1
  data.queues.push({...data.queues[0],branch:data.queues[0].branch+'-next',
    tasks:[{...data.queues[0].tasks[0],id:'other'}]})
  data.chain = true
  save(file,data)
  const roles = []
  await start({agent:async ctx => {
    if (ctx.task.id === 'other') return agent(ctx)
    roles.push(ctx.role)
    if (roles.length === 1) return 'CHECK 0'
    if (roles.length === 3) return 'Fix edge case\nCHANGES_REQUIRED'
    if (roles.length === 4) {
      fs.writeFileSync(join(ctx.task.work,'extra'),'fixed')
      return 'fixed'
    }
    return agent(ctx)
  }})
  const [a,b] = read(file).queues
  assert.deepEqual(roles,['build','fix','review','fix','review'])
  assert.equal(a.tasks[0].results[0].kind,'requested:0')
  assert.equal(a.tip,b.initial)
  assert.equal(b.tasks[0].state,'completed')
})

test('only one process resumes after a crash and a rejected contender cannot unlock it', {timeout:30000}, async t => {
  const {fork} = await import('node:child_process')
  const {once} = await import('node:events')
  const {root,run,start} = fixture(t)
  const worker = new URL('../scripts/lock-worker.js', import.meta.url)
  function spawnRunner() {
    const child = fork(worker, [root,run.id])
    t.after(() => { if (child.exitCode === null) child.kill() })
    return child
  }
  async function race(children) {
    await Promise.all(children.map(child => once(child,'message')))
    return Promise.all(children.map(async child => {
      const result = once(child,'message')
      child.send('resume')
      return (await result)[0]
    }))
  }
  const original = spawnRunner()
  assert.deepEqual(await race([original]), ['entered'])
  const exited = once(original,'exit')
  original.kill('SIGKILL')
  await exited

  const contenders = [spawnRunner(),spawnRunner()]
  const results = await race(contenders)
  assert.deepEqual([...results].sort(), ['Another run is active','entered'])
  await assert.rejects(start({agent}), /Another run is active/)
  const winner = contenders[results.indexOf('entered')]
  const stopped = once(winner,'exit')
  winner.kill('SIGKILL')
  await stopped
  const result = await start({agent})
  assert.ok(result.run.queues[0].tasks.every(task => task.state === 'completed'))
})

test('retry of an old review-loop failure verifies the existing work and writes a report',async t=>{
  const {start,file,root}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  save(file,data)
  await start({agent:async ctx=>{
    if(ctx.role==='review')return 'No verdict'
    return agent(ctx)
  }})
  const failed=read(file)
  const task=failed.queues[0].tasks[0]
  assert.equal(task.state,'needs_attention')
  assert.equal(task.error,'Ambiguous review verdict')
  assert.match(fs.readFileSync(failed.reportPath,'utf8'),/No verdict/)
  task.error='Fix budget exhausted' // old-version saved report
  delete task.reviews
  save(file,failed)
  const roles=[]
  await start({retry:{queue:0,id:'a'},agent:async ({role})=>{
    roles.push(role)
    return 'No blocking issues. Optional: follow-up.\nAPPROVE'
  }})
  const done=read(file)
  assert.deepEqual(roles,['review'])
  assert.equal(done.queues[0].tasks[0].state,'completed')
  const report=fs.readFileSync(done.reportPath,'utf8')
  assert.match(report,/Optional: follow-up/)
  assert.match(report,/Коммит:/)
})

test('preflight failure stops before worktrees or model calls',async t=>{
  const {start,file,repo}=fixture(t)
  const data=read(file)
  data.preflight=[[process.execPath,'-e','console.error("missing tool");process.exit(1)']]
  save(file,data)
  await assert.rejects(start({agent:()=>assert.fail('Must not call model')}),/Preflight 1 failed: missing tool/)
  assert.equal(git(repo,'branch','--format=%(refname:short)'),'dev')
  assert.ok(read(file).queues[0].tasks.every(t=>t.state==='pending'))
})

test('retry of old formatting failure fixes existing work rather than rebuilding',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  data.format=[[process.execPath,'-e','const fs=require("node:fs");if(fs.readFileSync(process.argv[1],"utf8")==="bad"){console.error("SyntaxError");process.exit(1)}','--','{files}']]
  save(file,data)
  await start({agent:async ctx=>{
    fs.writeFileSync(join(ctx.task.work,'a'),'bad')
    throw Error('simulate old formatter failure')
  }})
  const saved=read(file),task=saved.queues[0].tasks[0]
  task.phase='format:0'
  task.error='Formatting failed; inspect the format step'
  save(file,saved)
  const roles=[]
  await start({retry:{queue:0,id:'a'},agent:async ctx=>{
    roles.push(ctx.role)
    if(ctx.role==='fix') {
      assert.match(ctx.prompt,/SyntaxError/)
      return agent(ctx)
    }
    return 'APPROVE'
  }})
  assert.deepEqual(roles,['fix','review'])
  assert.equal(read(file).queues[0].tasks[0].state,'completed')
})

test('chained queues use independent repositories and profiles, including live edits',async t=>{
  const {root,repo}=fixture(t)
  const other=join(root,'other')
  git(root,'init','-b','main',other)
  git(other,'config','user.name','Test')
  git(other,'config','user.email','test@example.org')
  git(other,'commit','--allow-empty','-m','other base')
  const defaults={repo,base:'dev',model:'first/model',workDirectory:join(root,'work'),checks:[[process.execPath,'-e','process.exit(0)']]}
  const config={chain:true,queues:[
    {name:'first',profile:'First',settings:defaults,tasks:[{id:'one',prompt:'One'}]},
    {name:'second',profile:'Second',settings:{...defaults,repo:other,base:'main',model:'second/model'},tasks:[{id:'two',prompt:'Two'}]},
    {name:'third',profile:'Second',settings:{...defaults,repo:other,base:'main',model:'second/model'},tasks:[{id:'three',prompt:'Three'}]},
  ]}
  const run=prepare(config),file=join(root,run.id+'.json')
  config.queues[0].settings.model='changed profile'
  save(file,run)
  const {updateRunSettings,runView}=await import('../src/run-settings.js')
  const models=[]
  await executeRun(root,run.id,{agent:async ctx=>{
    models.push([ctx.task.id,ctx.role,ctx.run.model])
    if(ctx.task.id==='one'&&ctx.role==='build') {
      updateRunSettings(root,run.id,0,{model:'new/model',maxFixAttempts:5,checks:[[process.execPath,'-e','if(!require("fs").existsSync("one"))process.exit(1)']]})
      assert.equal(ctx.run.model,'first/model')
    }
    return agent(ctx)
  }})
  const stored=read(file),[a,b,c]=stored.queues
  assert.deepEqual(models,[['one','build','first/model'],['one','review','new/model'],['two','build','second/model'],['two','review','second/model'],['three','build','second/model'],['three','review','second/model']])
  assert.equal(git(repo,'ls-tree','--name-only',a.branch),'one')
  assert.equal(git(other,'ls-tree','--name-only',b.branch),'two')
  assert.equal(git(other,'ls-tree','--name-only',c.branch),'three\ntwo')
  assert.equal(b.initial,git(other,'rev-parse','main'))
  assert.equal(c.initial,b.tip)
  assert.equal(runView(root,stored).queues[0].settings.maxFixAttempts,5)
  assert.equal(stored.queues[0].settings.model,'first/model')
})

test('increasing exhausted budget from three to five retries existing code with remaining attempts',async t=>{
  const {start,file,root,run}=fixture(t)
  const data=read(file),q=data.queues[0]
  q.tasks.length=1
  data.push=false
  data.checks=[[process.execPath,'-e','if(require("fs").readFileSync("a","utf8")!=="5")process.exit(1)']]
  save(file,data)
  let fixes=0
  const roles=[]
  const changingAgent=async ({task,role})=>{
    roles.push(role)
    if(role==='review')return 'APPROVE'
    if(role==='build')fs.writeFileSync(join(task.work,'a'),'0')
    else {
      assert.equal(fs.readFileSync(join(task.work,'a'),'utf8'),String(fixes))
      fs.writeFileSync(join(task.work,'a'),String(++fixes))
    }
    return 'done'
  }
  await start({agent:changingAgent})
  const failed=read(file).queues[0].tasks[0]
  assert.equal(failed.error,'Fix budget exhausted')
  assert.equal(failed.fixAttempts,3)
  const {updateRunSettings}=await import('../src/run-settings.js')
  updateRunSettings(root,run.id,0,{maxFixAttempts:5})
  await start({agent:changingAgent,retry:{queue:0,id:'a'}})
  const done=read(file).queues[0].tasks[0]
  assert.equal(done.state,'completed')
  assert.equal(done.work,failed.work)
  assert.equal(done.fixAttempts,5)
  assert.ok(done.results.length>failed.results.length)
  assert.deepEqual(roles,['build','fix','fix','fix','fix','fix','review'])
})

test('manual push publishes only verified queue commits without resuming or enabling automatic push',async t=>{
  const {start,file,root,repo,run}=fixture(t)
  const data=read(file)
  data.push=false
  save(file,data)
  await assert.rejects(pushQueue(root,run.id,0),/No verified commits/)
  await start({agent})
  const before=read(file),q=before.queues[0]
  assert.equal(git(join(root,'origin'),'branch','--list'),'')
  const result=await pushQueue(root,run.id,0)
  assert.equal(result.queues[0].pushed,q.tip)
  assert.equal(git(join(root,'origin'),'rev-parse',q.branch),q.tip)
  assert.equal(git(repo,'rev-list','--count','dev'),'1')
  assert.deepEqual(result.queues[0].tasks,q.tasks)
  assert.equal(read(file).push,false)
  assert.equal(result.reportPath,before.reportPath)
  git(repo,'update-ref','refs/heads/'+q.branch,q.initial)
  await assert.rejects(pushQueue(root,run.id,0),/Queue branch changed externally/)
})

test('retry of the legacy diff limit reviews the existing work without rebuilding',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  save(file,data)
  await start({agent:async ctx=>{
    if(ctx.role==='review')throw Error('Split task for full review')
    return agent(ctx)
  }})
  const failed=read(file),task=failed.queues[0].tasks[0]
  assert.equal(task.error,'Split task for full review')
  task.phase='verify:0'
  save(file,failed)
  const roles=[]
  await start({retry:{queue:0,id:'a'},agent:async ({role})=>{
    roles.push(role)
    return 'APPROVE'
  }})
  assert.deepEqual(roles,['review'])
  assert.equal(read(file).queues[0].tasks[0].state,'completed')
})

test('pause during multipart review resumes only outstanding reviews on an unchanged tree',async t=>{
  const {start,file}=fixture(t)
  const run=read(file)
  run.contextLimit=4096
  run.queues[0].tasks.length=1
  save(file,run)
  const controller=new AbortController()
  let calls=0
  await assert.rejects(start({signal:controller.signal,agent:async ctx=>{
    if(ctx.role==='build') {
      fs.writeFileSync(join(ctx.task.work,'file'),'x'.repeat(13000))
      return 'entry point '+ 'S'.repeat(2000)
    }
    if(++calls===1) return 'Preserve API contract\nAPPROVE'
    controller.abort(Error('pause'))
    throw controller.signal.reason
  }}),/pause/)
  const paused=read(file).queues[0].tasks[0]
  assert.equal(paused.state,'running')
  assert.match(paused.summary,/entry point/)
  assert.equal(paused.reviews.length,1)
  await start({agent:async ctx=>{
    assert.equal(ctx.role,'review')
    assert.match(ctx.prompt,/Preserve API contract/)
    assert.doesNotMatch(ctx.prompt,/part 1 of/)
    return 'APPROVE'
  }})
  const done=read(file).queues[0].tasks[0]
  assert.equal(done.state,'completed')
  assert.equal(done.reviews.at(-1).final,true)
  assert.equal(done.results.filter(r=>r.kind==='verify:0').length,1)
})

test('retry setup retains the successful command prefix',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  data.setup=[[process.execPath,'-e','process.exit(0)'],[process.execPath,'-e','process.exit(1)']]
  save(file,data)
  await start({agent})
  const saved=read(file)
  saved.setup[1]=[process.execPath,'-e','process.exit(0)']
  save(file,saved)
  await start({agent,retry:{queue:0,id:'a'}})
  const task=read(file).queues[0].tasks[0]
  assert.equal(task.state,'completed')
  assert.deepEqual(task.results.map(r=>r.kind),['setup:0','setup:1','setup:1','verify:0'])
})

test('preflight failure does not block unrelated queues or repeat completed work',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  const first=data.queues[0]
  first.tasks.length=1
  const second=structuredClone(first)
  second.branch+='-second'
  second.name='second'
  const {queues,...settings}=data
  first.settings={...settings,preflight:[[process.execPath,'-e','process.exit(1)']]}
  second.settings=settings
  queues.push(second)
  save(file,data)
  await assert.rejects(start({agent}),/Preflight/)
  const stored=read(file)
  assert.equal(stored.queues[0].tasks[0].state,'pending')
  assert.equal(stored.queues[1].tasks[0].state,'completed')
  stored.queues[0].settings.preflight=[]
  stored.queues[1].settings.preflight=first.settings.preflight
  save(file,stored)
  await start({agent})
  assert.ok(read(file).queues.every(q=>q.tasks[0].state==='completed'))
})

test('missing developer session restarts a fix once with the plan, changed files and diagnostics',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.plan=true
  data.queues[0].tasks.length=1
  data.checks=[[process.execPath,'-e','if(require("fs").readFileSync("a","utf8")!=="good"){console.error("wrong value");process.exit(1)}']]
  save(file,data)
  let attempts=0
  await start({agent:async ctx=>{
    const {task,role,prompt}=ctx
    if(role==='plan') return 'Preserve the API'
    if(role==='build') {
      task.session='gone'
      fs.writeFileSync(join(task.work,'a'),'bad')
      return 'Partial implementation'
    }
    if(role==='fix') {
      if(!attempts++) throw Object.assign(Error('Missing session'),{code:'SESSION_MISSING'})
      assert.equal(task.session,null)
      for(const value of ['Preserve the API','wrong value','Partial implementation','Changed files:']) assert.ok(prompt.includes(value))
      fs.writeFileSync(join(task.work,'a'),'good')
      return 'Corrected'
    }
    return 'APPROVE'
  }})
  const task=read(file).queues[0].tasks[0]
  assert.equal(task.state,'completed')
  assert.equal(task.fixAttempts,1)
  assert.equal(attempts,2)
})

test('paused checks resume at the first unfinished command and changed code invalidates approval',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  data.checks.push(data.checks[0])
  save(file,data)
  const controller=new AbortController()
  await assert.rejects(start({agent,signal:controller.signal,notify(run){
    if(run.queues[0].tasks[0].phase==='verify:1')controller.abort(Error('pause'))
  }}),/pause/)
  const second=new AbortController()
  await assert.rejects(start({agent,signal:second.signal,notify(run){
    if(run.queues[0].tasks[0].reviews?.length)second.abort(Error('pause'))
  }}),/pause/)
  const paused=read(file).queues[0].tasks[0]
  assert.deepEqual(paused.results.map(r=>r.kind),['verify:0','verify:1'])
  fs.writeFileSync(join(paused.work,'a'),'updated')
  await start({agent:async ctx=>{
    assert.equal(ctx.role,'review')
    assert.match(ctx.prompt,/updated/)
    return 'APPROVE'
  }})
  const done=read(file).queues[0].tasks[0]
  assert.equal(done.state,'completed')
  assert.equal(done.reviews.length,2)
  assert.equal(done.results.length,4)
})

test('mixed profile and default queues isolate optional prompts and OpenCode config',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.instructions='DEFAULT ONLY'
  data.opencodeConfig=join(data.repo,'defaults.json')
  const first=data.queues[0]
  first.tasks.length=1
  const other=structuredClone(first)
  other.name='profile'
  other.branch+='-profile'
  other.settings={repo:data.repo,base:data.base,checks:data.checks,setup:[],model:'other',workDirectory:data.workDirectory}
  data.queues.push(other)
  save(file,data)
  await start({agent:async ctx=>{
    assert.equal(ctx.prompt.includes('DEFAULT ONLY'),ctx.run.model==='fake')
    if(ctx.run.model==='other') assert.equal(ctx.run.opencodeConfig,undefined)
    return agent(ctx)
  }})
  assert.ok(read(file).queues.every(q=>q.tasks[0].state==='completed'))
})

test('distinct requested checks can exceed six and whitespace goes to fix',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  data.checks=Array.from({length:7},(_,i)=>[process.execPath,'-e','process.exit(0)',String(i)])
  save(file,data)
  let index=0
  await start({agent:async ctx=>{
    if(ctx.role==='review') return 'APPROVE'
    if(index<7) return 'CHECK '+index++
    if(index++===7) {
      fs.writeFileSync(join(ctx.task.work,'a'),'bad  \n')
      return 'done'
    }
    assert.match(ctx.prompt,/trailing whitespace/)
    return agent(ctx)
  }})
  const task=read(file).queues[0].tasks[0]
  assert.equal(task.state,'completed')
  assert.equal(task.results.length,14)
  assert.equal(task.fixAttempts,1)
})

test('one transient recovery preserves partial edits and a persistent failure stops',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  save(file,data)
  let attempts=0
  await start({agent:async ctx=>{
    attempts++
    const file=join(ctx.task.work,'a')
    if(attempts===1) fs.writeFileSync(file,'partial')
    else {
      assert.match(ctx.prompt,/Continue interrupted work/)
      assert.equal(fs.readFileSync(file,'utf8'),'partial')
    }
    throw Object.assign(Error('socket hang up'),{code:'TRANSIENT'})
  }})
  assert.equal(attempts,2)
  const task=read(file).queues[0].tasks[0]
  assert.equal(task.state,'needs_attention')
  assert.equal(task.error,'socket hang up')
})

test('a tool loop recovers once with original task, plan and partial work',async t=>{
  const {start,file}=fixture(t)
  const data=read(file)
  data.queues[0].tasks.length=1
  data.queues[0].tasks[0].plan='keep this plan'
  save(file,data)
  let builds=0
  await start({agent:async ({task,role,prompt})=>{
    if(role==='review')return 'APPROVE'
    if(!builds++){
      task.session='stalled'
      fs.writeFileSync(join(task.work,'progress.txt'),'partial')
      throw Object.assign(Error('repeated tools'),{code:'TOOL_LOOP'})
    }
    assert.equal(task.session,null)
    assert.match(prompt,/keep this plan/)
    assert.match(prompt,/Task: A/)
    assert.match(prompt,/progress.txt/)
    assert.equal(fs.readFileSync(join(task.work,'progress.txt'),'utf8'),'partial')
    return 'done'
  }})
  assert.equal(builds,2)
  assert.equal(read(file).queues[0].tasks[0].state,'completed')
})

test('CUDA OOM retries only the interrupted review once and never approves a second failure',async t=>{
  const original=globalThis.fetch
  t.after(()=>{globalThis.fetch=original})
  for(const persistent of [false,true]){
    const {start,file}=fixture(t)
    const data=read(file)
    const q=data.queues[0]
    q.tasks.length=1
    ;(q.settings??data).polystrataPort=8080
    save(file,data)
    const health={service:'strata',model:'test',loaded:true}
    const responses=[health,{status:'unloaded'},{status:'loaded'},health]
    globalThis.fetch=async()=>Response.json(responses.shift())
    const roles=[]
    await start({agent:async ctx=>{
      roles.push(ctx.role)
      if(ctx.role==='review'&&(persistent||roles.length===2)) throw Object.assign(Error('cudaMemGetInfo: out of memory'),{code:'CUDA_OOM'})
      return agent(ctx)
    }})
    const task=read(file).queues[0].tasks[0]
    assert.deepEqual(roles,['build','review','review'])
    assert.equal(task.state,persistent?'needs_attention':'completed')
    assert.equal(!!task.commit,!persistent)
    assert.equal(responses.length,0)
  }
})

test('resuming a legacy named branch publishes a readable commit without renaming it',async t=>{
  const {start,file,repo}=fixture(t)
  const data=read(file),q=data.queues[0]
  q.branch='queue/'+data.id+'-1'
  q.tasks.length=1
  q.tasks[0].prompt='# Сохранить версии конфигураций\nПриватные детали'
  save(file,data)
  await start({agent})
  assert.equal(git(repo,'log','-1','--format=%s',q.branch),'Сохранить версии конфигураций')
})

test('silent OpenCode retries only the interrupted stage and keeps partial edits',async t=>{
  for(const persistent of [false,true]){
    const {start,file}=fixture(t)
    const data=read(file)
    data.queues[0].tasks.length=1
    save(file,data)
    const roles=[]
    await start({agent:async ctx=>{
      const {task,role,prompt}=ctx
      roles.push(role)
      const path=join(task.work,'partial.txt')
      if(roles.length===1){
        fs.writeFileSync(path,'saved')
        task.session='interrupted'
      } else if(role==='build'){
        assert.equal(task.session,null)
        assert.match(prompt,/partial.txt/)
        assert.equal(fs.readFileSync(path,'utf8'),'saved')
      }
      if(persistent||roles.length===1) throw Object.assign(Error('silent'),{code:'IDLE_TIMEOUT'})
      return agent(ctx)
    }})
    const task=read(file).queues[0].tasks[0]
    assert.deepEqual(roles,persistent?['build','build']:['build','build','review'])
    assert.equal(task.state,persistent?'needs_attention':'completed')
    assert.equal(!!task.commit,!persistent)
  }
})

test('unchanged review correction gets one fresh attempt within the profile budget',async t=>{
  for(const budget of [1,2]){
    const {start,file}=fixture(t)
    const data=read(file),q=data.queues[0]
    q.tasks.length=1
    ;(q.settings??data).maxFixAttempts=budget
    save(file,data)
    let fixes=0
    await start({agent:async ({role,task,prompt})=>{
      const path=join(task.work,'new.sql')
      if(role==='build'){
        fs.writeFileSync(path,'SELECT 1;')
        return 'Added SQL'
      }
      if(role==='review'){
        assert.match(prompt,/missing final newline/)
        return fs.readFileSync(path,'utf8').endsWith('\n')?'APPROVE':'MAJOR: required newline in new.sql\nCHANGES_REQUIRED'
      }
      assert.equal(role,'fix')
      assert.equal(task.session,null)
      assert.match(prompt,/required newline in new.sql/)
      task.session='fix-session'
      if(++fixes===1)return 'No changes to apply: oldString and newString are identical.'
      assert.match(prompt,/different edit method/)
      fs.appendFileSync(path,'\n')
      return 'Added newline'
    }})
    const task=read(file).queues[0].tasks[0]
    assert.equal(fixes,budget)
    assert.equal(task.state,budget===2?'completed':'needs_attention')
    assert.equal(!!task.commit,budget===2)
  }
})

for(const outcome of ['withdraw','correct','unchanged','ambiguous','cycle','failed check']) {
  test('unchanged review clarification: '+outcome,async t=>{
    const {start,file}=fixture(t)
    const data=read(file)
    data.queues[0].tasks.length=1
    data.maxFixAttempts=5
    if(outcome==='failed check') data.checks=[[process.execPath,'-e',
      'if(require("node:fs").existsSync('+JSON.stringify(file+'.fail')+'))process.exit(1)']]
    save(file,data)
    let fixes=0,clarifications=0
    const prompts=[]
    await start({agent:async ({task,role,prompt,reviewMode,reviewer})=>{
      const path=join(task.work,'value.txt')
      if(role==='build') {
        fs.writeFileSync(path,'A')
        return 'initial implementation'
      }
      if(role==='review') {
        if(prompt.includes('Unchanged correction.')) {
          clarifications++
          assert.equal(reviewer,undefined)
          assert.equal(reviewMode.focused,true)
          assert.match(prompt,/original blocker/)
          assert.match(prompt,/I misunderstood the requirement/)
          if(outcome==='withdraw') return 'Current value meets the requirement.\nAPPROVE'
          if(outcome==='ambiguous') return 'unsure'
          return 'MAJOR: value.txt must contain B instead of A\nCHANGES_REQUIRED'
        }
        if(fixes===2 && outcome==='correct') return 'APPROVE'
        return 'MAJOR: original blocker in value.txt\nCHANGES_REQUIRED'
      }
      prompts.push(prompt)
      task.session='old'
      fixes++
      if(outcome==='failed check') fs.writeFileSync(file+'.fail','')
      if(outcome==='cycle') fs.writeFileSync(path,fixes===1?'B':'A')
      if(fixes===2 && outcome==='correct') fs.writeFileSync(path,'B')
      return 'I misunderstood the requirement'
    }})
    const task=read(file).queues[0].tasks[0]
    assert.equal(clarifications,['cycle','failed check'].includes(outcome)?0:1)
    assert.equal(task.state,['withdraw','correct'].includes(outcome)?'completed':'needs_attention')
    if(['correct','unchanged'].includes(outcome)) {
      assert.equal(fixes,2)
      assert.match(prompts[1],/must contain B instead of A/)
      assert.doesNotMatch(prompts[1],/original blocker/)
    }
    if(outcome==='ambiguous') assert.equal(task.error,'Ambiguous review verdict')
    if(['cycle','unchanged'].includes(outcome)) assert.equal(task.error,'No progress or repeated changes')
  })
}
