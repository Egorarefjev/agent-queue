import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, snapshot } from '../src/git.js'
import { develop } from '../src/workflow.js'
import { dependencyIssue } from '../src/dependencies.js'
import { lookup } from '../src/docs-server.js'
import { handoff } from '../src/guidance.js'
import { opencode } from '../src/opencode.js'

function fixture(t) {
  const work=fs.mkdtempSync(join(tmpdir(),'queue-research-'))
  t.after(()=>fs.rmSync(work,{force:true,recursive:true,maxRetries:5}))
  const write=(file,data)=>fs.writeFileSync(join(work,file),data)
  git(work,'init','-b','dev')
  fs.mkdirSync(join(work,'nested'))
  write('nested/package.json','{"dependencies":{"a":"1"}}')
  write('go.sum','old')
  git(work,'add','.')
  git(work,'-c','user.name=Test','-c','user.email=test@example.org','commit','-m','base')
  const task={work,base:git(work,'rev-parse','HEAD'),needs:[],calls:[],results:[],prompt:'Test'}
  const run={setup:[],checks:[],model:'mock',queues:[{tasks:[task]}]}
  return {task,run,write,ctx:{run,task,queue:run.queues[0],save(){},signal:new AbortController().signal}}
}

test('dependency policy compares nested manifests, additions and renames but allows scripts',t=>{
  const {task:{work,base},write}=fixture(t)
  const issue=()=>dependencyIssue(work,base,snapshot(work,base))
  write('nested/package.json','{"scripts":{"test":"node --test"},"dependencies":{"a":"1"}}')
  fs.mkdirSync(join(work,'.serena'))
  write('.serena/project.yml','local')
  assert.equal(issue(),null)
  write('nested/package.json','{"dependencies":{"a":"2"}}')
  assert.match(issue(),/package.json/)
  write('nested/package.json','{"dependencies":{"a":"1"}}')
  write('pnpm-lock.yaml','new')
  assert.match(issue(),/pnpm-lock/)
  fs.unlinkSync(join(work,'pnpm-lock.yaml'))
  fs.renameSync(join(work,'go.sum'),join(work,'other'))
  assert.match(issue(),/go.sum/)
})

test('blocked dependency edits never reach requested checks or review',async t=>{
  const {ctx,write,task,run}=fixture(t)
  run.checks=[['node','--version']]
  await assert.rejects(develop(ctx,async ({role})=>{
    if(role==='build') {write('go.mod','bad');return 'CHECK 0'}
    assert.equal(role,'fix')
    return 'done'
  }),/No progress/)
  assert.equal(task.results.length,0)
})

test('incremental review resumes its reviewer, then clarifies one unchanged correction independently',async t=>{
  const {ctx,task,write,run}=fixture(t)
  run.checks=[[process.execPath,'--version']]
  let reviews=0
  await assert.rejects(develop(ctx,async ({role,reviewer,prompt})=>{
    if(role==='review') {
      reviews++
      if(reviews===3) {
        assert.equal(reviewer,undefined)
        assert.match(prompt,/Previous blockers:\s+Missing case/)
        assert.match(prompt,/Last correction report:\s+done/)
      } else if(reviews===2) {
        assert.equal(reviewer,'reviewer')
        assert.match(prompt,/Correction diff/)
        assert.match(prompt,/\+second/)
      }
      task.calls.push({session:'reviewer',role,model:run.model,success:true})
      return 'Missing case\nCHANGES_REQUIRED'
    }
    write('file.js','// other implementation details\n'.repeat(160)+(role==='build'?'first':'second'))
    return 'done'
  }),/No progress/)
  assert.equal(reviews,3)
  assert.equal(task.results.length,3)
})

test('only intermediate syntax results reused, final verification still runs',async t=>{
  const {ctx,task,write,run}=fixture(t)
  run.checks=[['node','--check','file.js']]
  let n=0
  await develop(ctx,async ({role})=>{
    if(role==='review') return 'APPROVE'
    write('file.js','true')
    return ++n<3?'CHECK 0':'done'
  })
  assert.equal(task.reusedChecks,1)
  assert.deepEqual(task.results.map(r=>r.kind),['requested:0','verify:0'])
})

test('lookup only permits fixed topics, no task text or URLs',async()=>{
  await assert.rejects(lookup('https://example.com/secret',assert.fail),/Unknown/)
  const response=await lookup('postgres-locking',async url=>{
    if(url.includes('context7.com')) throw Error()
    assert.equal(url,'https://www.postgresql.org/docs/current/explicit-locking.html')
    return 'docs'
  })
  assert.match(response,/docs/)
  assert.equal(handoff({calls:[{role:'plan',success:true,journal:[{name:'read',file:'one'},{name:'read',file:'two',failed:true}]}]}).includes('two'),false)
})

test('review CLI resumes only its own session, counts repeated reads and limits tools',async t=>{
  const {ctx,task}=fixture(t)
  task.session='developer'
  task.calls.push({role:'review',model:'mock',session:'reviewer',success:true})
  const script=`
    const {permission,mcp}=JSON.parse(process.env.OPENCODE_CONFIG_CONTENT)
    const sessionID=process.argv[process.argv.indexOf('--session')+1]
    for(let i=0;i<2;i++) console.log(JSON.stringify({type:'tool_use',sessionID,part:{tool:'read',state:{input:{filePath:'a.js'}}}}))
    console.log(JSON.stringify({type:'text',sessionID,part:{text:JSON.stringify([permission.edit,permission['*'],permission.qdocs_lookup,mcp.qdocs.type])}}))
  `
  const ask=reviewer=>opencode({...ctx,role:'review',reviewer,prompt:'test'},[process.execPath,'-e',script,'--'])
  await assert.rejects(ask('developer'),/Invalid reviewer/)
  assert.deepEqual(JSON.parse(await ask('reviewer')),['deny','deny','allow','local'])
  assert.equal(task.calls.at(-1).repeats,1)
  assert.equal(task.session,'developer')
})

test('public solution searches cannot submit arbitrary text or API keys',async()=>{
  for(const [provider,host] of [['npm','registry.npmjs.org'],['github','api.github.com']]) {
    await assert.rejects(lookup(provider+'-retry?private',assert.fail),/Unknown/)
    const result=await lookup(provider+'-retry',async (url,headers)=>{
      assert.equal(new URL(url).hostname,host)
      assert.equal(headers,undefined)
      assert.match(url,/exponential\+backoff/)
      return 'candidates'
    })
    assert.match(result,/Do not install/)
  }
})

test('review corrections keep blockers across a pause and a failing verification',async t=>{
  const {ctx,task,run,write}=fixture(t)
  task.plan='Original plan contents'
  run.checks=[[process.execPath,'-e',`if(require('node:fs').readFileSync('file.js','utf8')==='partial'){
    console.error('broken assertion');process.exit(1)
  }`]]
  const roles=[]
  await assert.rejects(develop(ctx,async ({role,skills,prompt})=>{
    roles.push(role)
    if(role==='build') {
      assert.ok(skills.includes('planned-implementation'))
      write('file.js','initial')
      return 'built'
    }
    if(role==='review') return 'MAJOR: wrong owner\nCHANGES_REQUIRED'
    assert.deepEqual(skills,['correction','checks'])
    assert.match(prompt,/wrong owner/)
    write('file.js','partial')
    throw Error('interrupted')
  }),/interrupted/)
  assert.match(task.pendingReview,/wrong owner/)
  const restored=JSON.parse(JSON.stringify(task))
  await develop({...ctx,task:restored,queue:{tasks:[restored]}},async ({role,skills,prompt})=>{
    roles.push(role)
    if(role==='review') {
      assert.ok(skills.includes('review'))
      return 'APPROVE'
    }
    assert.equal(role,'fix')
    assert.deepEqual(skills,['correction','checks'])
    assert.match(prompt,/wrong owner/)
    assert.match(prompt,/broken assertion/)
    assert.doesNotMatch(prompt,/Original plan contents/)
    write('file.js','finished')
    return 'fixed'
  })
  assert.deepEqual(roles,['build','review','fix','fix','review'])
  assert.equal(restored.pendingReview,undefined)
})

test('enabling planning during verification never replans existing work',async t=>{
  const {ctx,task,run,write}=fixture(t)
  task.implementationReady=true
  run.plan=true
  write('file.js','done')
  const roles=[]
  await develop(ctx,async ({role})=>{roles.push(role);return 'APPROVE'})
  assert.deepEqual(roles,['review'])
})

test('requested checks retain correction guidance across success and failure',async t=>{
  const {ctx,task,run,write}=fixture(t)
  task.plan='Implementation proposal'
  run.checks=[[process.execPath,'--check','file.js']]
  let fixes=0
  await develop(ctx,async ({role,skills,prompt})=>{
    if(role==='build') {write('file.js','const =');return 'CHECK 0'}
    if(role==='review') return 'APPROVE'
    assert.deepEqual(skills,['correction','checks'])
    if(!fixes++) {
      assert.match(prompt,/SyntaxError/)
      write('file.js','const value = 1')
      return 'CHECK 0'
    }
    assert.match(prompt,/Check passed/)
    return 'done'
  })
  assert.equal(fixes,2)
})
