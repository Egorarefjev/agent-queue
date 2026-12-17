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
