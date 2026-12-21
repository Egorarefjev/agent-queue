import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../src/git.js'
import { reviewTask } from '../src/recheck.js'

function fixture(t,file='internal.js') {
  const work=fs.mkdtempSync(join(tmpdir(),'queue-recheck-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={base:git(work,'rev-parse','HEAD'),work}
  const run={model:'mock',contextLimit:262144}
  const prompts=[],modes=[]
  fs.mkdirSync(join(work,"migrations"))
  const code=Array.from({length:80},(_,i)=>'const item'+i+' = '+i).join('\n')
  async function review(line,...answers) {
    fs.writeFileSync(join(work,file),code+'\n'+line+'\n')
    git(work,'add','-A')
    const tree=git(work,'write-tree')
    const diff=git(work,'diff',task.base,tree)
    return reviewTask({run,task,tree,diff,brief:'Task with plan',requirements:'Task',save(){},current:()=>true,
      ask:async(role,prompt,session,mode)=>{modes.push(mode);assert.equal(role,'review');prompts.push(prompt);return answers.shift()}})
  }
  return {review,task,run,prompts,work,modes}
}

test('rechecks keep the original blockers and cumulative delta until approval',async t=>{
  const {review,task,prompts}=fixture(t)
  await review('bad','MAJOR: first\nCRITICAL: second\nCHANGES_REQUIRED')
  const original=task.reviews[0].tree
  assert.equal(await review('partial','MAJOR: remaining\nCHANGES_REQUIRED'),'MAJOR: remaining')
  assert.equal(await review('fixed','APPROVE'),'')
  assert.equal(prompts.length,3)
  for(const prompt of prompts.slice(1)){
    assert.match(prompt,/Focused follow-up/)
    assert.match(prompt,/first\nCRITICAL: second/)
    assert.doesNotMatch(prompt,/const item0 /)
  }
  assert.match(prompts[2],/remaining/)
  assert.match(prompts[2],/-bad/)
  assert.match(prompts[2],/\+fixed/)
  assert.equal(task.reviews.at(-1).previousTree,original)
})

for(const reason of ['contract','new file','model','missing tree','escalation','ambiguous']){
  test('full review on '+reason,async t=>{
    const {review,task,run,prompts,work,modes}=fixture(t)
    await review('bad','MAJOR: defect\nCHANGES_REQUIRED')
    if(reason==='model') run.model='other'
    if(reason==='new file')fs.writeFileSync(join(work,'new.js'),'new')
    if(reason==='missing tree')task.recheck.tree='0'.repeat(40)
    const replies=reason==='escalation'?['FULL_REVIEW']:reason==='ambiguous'?['maybe']:[]
    assert.equal(await review(reason==='contract'?'export const value = 2':'fixed',...replies,'APPROVE'),'')
    assert.equal(prompts.length,2+replies.length)
    assert.match(prompts.at(-1),/const item0 /)
    assert.equal(task.reviews.at(-1).previousTree,undefined)
  })
}

test('requested owner key on a new migration gets focused review; other SQL escalates',async t=>{
  const {review,modes}=fixture(t,'migrations/022.sql')
  await review('id uuid PRIMARY KEY','MAJOR: add UNIQUE (user_id, id)\nCHANGES_REQUIRED')
  await review('id uuid PRIMARY KEY,\n  UNIQUE (user_id, id)','MAJOR: remaining\nCHANGES_REQUIRED')
  await review('id uuid PRIMARY KEY,\n  UNIQUE (user_id, id)\nDROP TABLE jobs','APPROVE')
  assert.deepEqual(modes.map(m=>m.focused),[false,true,false])
  assert.match(modes[2].name,/SQL/)
})

test('a cited local route fix is focused but an access check is fully reviewed',async t=>{
  const {review,modes}=fixture(t,'routes.js')
  await review('const page = limit','MAJOR: routes.js fix limit\nCHANGES_REQUIRED')
  await review('const page = limit + 1','MAJOR: routes.js check owner\nCHANGES_REQUIRED')
  await review('const page = owner ? limit : 0','APPROVE')
  assert.deepEqual(modes.map(m=>m.focused),[false,true,false])
})
