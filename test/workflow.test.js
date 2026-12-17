import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { develop } from '../src/workflow.js'
import { git } from '../src/git.js'

test('the full plan is saved and passed to the developer without truncation', async t=>{
  const work = fs.mkdtempSync(join(tmpdir(),'queue-plan-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const completePlan = 'Important first constraint\n' + 'Reuse the existing client and verify its contract.\n'.repeat(300) + 'Final check'
  const task = {work,id:'a',prompt:'Plan and implement',base:git(work,'rev-parse','HEAD'),needs:[],results:[]}
  const run = {plan:true,setup:[],checks:[[process.execPath,'-e','process.exit(0)']]}
  const queue = {tasks:[task]}
  const roles = []
  let savedPlan = false
  await develop({run,task,queue,signal:new AbortController().signal,save(){
    if (task.phase === 'plan' && task.plan === completePlan) savedPlan = true
  }},async ({role,prompt})=>{
    roles.push(role)
    if (role==='plan') return completePlan
    if (role==='build') {
      assert.ok(savedPlan)
      assert.ok(prompt.includes(completePlan))
      fs.writeFileSync(join(work,'change.js'),'// implemented\n')
      return 'Done'
    }
    return 'APPROVE'
  })
  assert.deepEqual(roles,['plan','build','review'])
  assert.equal(task.plan,completePlan)
})

test('a high-context fix starts fresh with task, plan, worktree status and failed check',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-fix-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'Original task constraint',plan:'Original plan constraint',base:git(work,'rev-parse','HEAD'),needs:[],results:[],calls:[]}
  const run={plan:true,contextLimit:1000,fixContextThreshold:70,setup:[],checks:[[process.execPath,'-e','if(require("node:fs").readFileSync("result.txt","utf8")!=="good"){console.error("specific failure");process.exit(1)}']]}
  const roles=[]
  await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role,prompt,sessionDecision})=>{
    roles.push(role)
    if(role==='build'){
      task.session='original'
      task.calls.push({session:'original',role,success:true,samples:[{total:900}]})
      fs.writeFileSync(join(work,'result.txt'),'bad')
      return 'Previous build summary'
    }
    if(role==='fix'){
      assert.equal(task.session,null)
      assert.equal(sessionDecision.fresh,true)
      for(const part of ['Original task constraint','Original plan constraint','result.txt','Previous build summary','specific failure','CHECK <index>']) assert.ok(prompt.includes(part),part)
      assert.equal(fs.readFileSync(join(work,'result.txt'),'utf8'),'bad')
      task.session='new'
      fs.writeFileSync(join(work,'result.txt'),'good')
      return 'Fixed'
    }
    return 'APPROVE'
  })
  assert.deepEqual(roles,['build','fix','review'])
  assert.match(task.results[0].diagnostic,/specific failure/)
})

test('requested check fix below the threshold reuses the developer session',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-reuse-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'Original task',base:git(work,'rev-parse','HEAD'),needs:[],results:[],calls:[]}
  const run={contextLimit:1000,setup:[],checks:[[process.execPath,'-e','process.exit(0)']]}
  const roles=[]
  await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role,prompt,sessionDecision})=>{
    roles.push(role)
    if(role==='build'){
      task.session='original'
      task.calls.push({session:'original',role,success:true,samples:[{total:300}]})
      fs.writeFileSync(join(work,'result.txt'),'good')
      return 'CHECK 0'
    }
    if(role==='fix'){
      assert.equal(task.session,'original')
      assert.equal(sessionDecision.fresh,false)
      assert.equal(prompt,'Check passed\nContinue the same task.')
      return 'Done'
    }
    return 'APPROVE'
  })
  assert.deepEqual(roles,['build','fix','review'])
})
