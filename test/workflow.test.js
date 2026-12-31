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
  const run = {instructions:'COMMON',planPrompt:'PLAN_ONLY',buildPrompt:'BUILD_ONLY',reviewPrompt:'REVIEW_ONLY',plan:true,setup:[],checks:[[process.execPath,'-e','process.exit(0)']]}
  const queue = {tasks:[task]}
  const roles = []
  let savedPlan = false
  await develop({run,task,queue,signal:new AbortController().signal,save(){
    if (task.phase === 'plan' && task.plan === completePlan) savedPlan = true
  }},async ({role,prompt,skills})=>{
    assert.ok(prompt.includes('COMMON')&&prompt.includes(task.prompt))
    for(const key of ['plan','build','review']) assert.equal(prompt.includes(key.toUpperCase()+'_ONLY'),role===key)
    roles.push(role)
    if (role==='plan') {assert.match(prompt,/entire implementation plan in English/);return completePlan}
    if (role==='build') {
      assert.ok(savedPlan)
      assert.ok(skills.includes('planned-implementation'))
      assert.doesNotMatch(prompt,/verify it against the current code/)
      assert.ok(prompt.includes(completePlan))
      fs.writeFileSync(join(work,'change.js'),'// implemented\n')
      return 'Done'
    }
    assert.ok(skills.includes('review'))
    assert.match(prompt,/verify it against the current code/)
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
  const run={buildPrompt:"Developer rules",fixPrompt:"Fix rules",plan:true,contextLimit:1000,fixContextThreshold:70,setup:[],checks:[[process.execPath,'-e','if(require("node:fs").readFileSync("result.txt","utf8")!=="good"){console.error("specific failure");process.exit(1)}']]}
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
      assert.doesNotMatch(prompt,/Developer rules|Original plan constraint/)
      for(const part of ['Fix rules','Original task constraint','result.txt','Previous build summary','specific failure','CHECK <index>']) assert.ok(prompt.includes(part),part)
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
      if(roles.length===3) {
        assert.equal(task.session,null)
        assert.equal(sessionDecision.reason,'instructions_changed')
        assert.match(prompt,/Updated fix instructions/)
        assert.match(prompt,/Original task/)
        return 'Done'
      }
      assert.equal(task.session,'original')
      assert.equal(sessionDecision.fresh,false)
      assert.equal(prompt,'Check passed\nContinue the same task.')
      run.fixPrompt='Updated fix instructions'
      return 'CHECK 0'
    }
    return 'APPROVE'
  })
  assert.deepEqual(roles,['build','fix','fix','review'])
})

test('failed assertions survive noisy checks and reach the next fix',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-diagnostic-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'Fix assertion',base:git(work,'rev-parse','HEAD'),needs:[],results:[],calls:[]}
  const run={setup:[],checks:[[process.execPath,'-e',[
    'if(require("node:fs").readFileSync("result.txt","utf8")==="good")process.exit(0)',
    'console.error("✖ owner queue assertion failed")',
    'console.error("AssertionError: expected 2, actual 1")',
    'for(let i=0;i<1000;i++)console.log("✔ successful unrelated test "+i)',
    'process.exitCode=1',
  ].join(';')]]}
  const roles=[]
  await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role,prompt})=>{
    roles.push(role)
    if(role==='build'){
      fs.writeFileSync(join(work,'result.txt'),'bad')
      return 'Done'
    }
    if(role==='fix'){
      assert.match(prompt,/owner queue assertion failed/)
      assert.match(prompt,/expected 2, actual 1/)
      fs.writeFileSync(join(work,'result.txt'),'good')
      return 'Fixed'
    }
    return 'APPROVE'
  })
  assert.deepEqual(roles,['build','fix','review'])
  assert.match(task.results[0].diagnostic,/expected 2, actual 1/)
  assert.ok(task.results[0].diagnostic.length<17000)
})

test('setup failure identifies the correct indexed command',async t=>{
  const task={work:process.cwd(),id:'a',prompt:'Setup',needs:[],results:[]}
  const run={setup:[[process.execPath,'-e','process.exit(0)'],[process.execPath,'-e','console.error("second setup failed");process.exit(1)']]}
  await assert.rejects(develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},()=>assert.fail('Agent must not run')),/Setup failed/)
  assert.deepEqual(task.results.map(r=>[r.kind,r.code]),[['setup:0',0],['setup:1',1]])
  assert.match(task.results[1].diagnostic,/second setup failed/)
})

test('repeating identical failed work stops and preserves the actual issue',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-repeated-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'Fix assertion',base:git(work,'rev-parse','HEAD'),needs:[],results:[],calls:[]}
  const run={setup:[],checks:[[process.execPath,'-e','console.error("AssertionError: current failure");process.exit(1)']]}
  const roles=[]
  await assert.rejects(develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role})=>{
    roles.push(role)
    if(role==='build')fs.writeFileSync(join(work,'result.txt'),'bad')
    return 'Done'
  }),/No progress or repeated changes/)
  assert.deepEqual(roles,['build','fix','fix'])
  assert.match(task.lastIssue.message,/current failure/)
  assert.equal(fs.readFileSync(join(work,'result.txt'),'utf8'),'bad')
})

test('review reports with a final verdict, clarification and stopped review retries',async t=>{
  const scenarios=[
    {name:'report approval',answers:['No blocking issues. Optional: more coverage.\n\nAPPROVE'],roles:['build','review'],verdicts:['APPROVE']},
    {name:'clarified approval',answers:['Looks good.','APPROVE'],roles:['build','review','review'],verdicts:['INVALID','APPROVE']},
    {name:'ambiguous twice',answers:['Looks good.','No problems.'],roles:['build','review','review'],verdicts:['INVALID','INVALID'],failed:true},
    {name:'review retry',answers:['Verified existing work.\nAPPROVE'],roles:['review'],verdicts:['APPROVE'],verifyExisting:true},
    {name:'blocking findings',answers:['Repair edge case.\nCHANGES_REQUIRED','Fixed.\nAPPROVE'],roles:['build','review','fix','review'],verdicts:['CHANGES_REQUIRED','APPROVE']},
  ]
  for(const scenario of scenarios) await t.test(scenario.name,async sub=>{
    const work=fs.mkdtempSync(join(tmpdir(),'queue-review-'))
    sub.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
    git(work,'init','-b','dev')
    git(work,'config','user.name','Test')
    git(work,'config','user.email','test@example.org')
    git(work,'commit','--allow-empty','-m','base')
    const task={work,id:'a',prompt:'Review task',base:git(work,'rev-parse','HEAD'),needs:[],results:[],calls:[]}
    const run={setup:[],checks:[[process.execPath,'-e','process.exit(0)']]}
    const roles=[],answers=[...scenario.answers]
    if(scenario.verifyExisting) fs.writeFileSync(join(work,'change.txt'),'existing')
    const result=develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){},verifyExisting:scenario.verifyExisting},async ({role,prompt})=>{
      roles.push(role)
      if(role==='review') return answers.shift()
      if(role==='fix')assert.match(prompt,/Repair edge case/)
      fs.writeFileSync(join(work,'change.txt'),role)
      return 'Done'
    })
    if(scenario.failed) await assert.rejects(result,/Ambiguous review verdict/)
    else await result
    assert.deepEqual(roles,scenario.roles)
    assert.deepEqual(task.reviews.map(r=>r.verdict),scenario.verdicts)
    if(scenario.verifyExisting) assert.equal(fs.readFileSync(join(work,'change.txt'),'utf8'),'existing')
    if(scenario.name==='report approval')assert.match(task.reviews[0].notes,/Optional: more coverage/)
  })
})

test('configured fix budget limits changes even when each attempt differs',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-budget-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'Implement',base:git(work,'rev-parse','HEAD'),needs:[],results:[]}
  const run={maxFixAttempts:1,setup:[],checks:[[process.execPath,'-e','process.exit(1)']]}
  const roles=[]
  await assert.rejects(develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role})=>{
    roles.push(role)
    fs.writeFileSync(join(work,'result.txt'),role+'\n')
    return 'Done'
  }),/Fix budget exhausted/)
  assert.deepEqual(roles,['build','fix'])
})

test('large diffs are reviewed completely and a rejected part requires a fix',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-large-review-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'Original task',base:git(work,'rev-parse','HEAD'),needs:[],results:[]}
  const run={contextLimit:262144,setup:[],checks:[]}
  const roles=[]
  const verify=[]
  let fixed=false, originalDiff
  const tree=await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role,prompt})=>{
    roles.push(role)
    if(role==='build'){
      fs.writeFileSync(join(work,'large.txt'),'x'.repeat(140000)+'\nEND_OF_DIFF\n')
      return 'Done'
    }
    if(role==='fix'){
      assert.match(prompt,/Fix the ending/)
      fs.writeFileSync(join(work,'large.txt'),'fixed\n')
      fixed=true
      return 'Fixed'
    }
    if(!fixed){
      originalDiff=git(work,'diff','--cached','--no-ext-diff',task.base)
      verify.push(prompt)
      if(prompt.includes('END_OF_DIFF'))return 'Fix the ending\nCHANGES_REQUIRED'
    }
    return 'APPROVE'
  })
  assert.deepEqual(roles,['build','review','fix','review'])
  assert.equal(verify.length,1)
  assert.equal(verify.map(p=>p.split('\nDiff:\n')[1]).join(''),originalDiff)
  assert.equal(tree,git(work,'write-tree'))
})

test('review corrections isolate development history and preserve every blocker through recovery',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-review-fix-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'Original requirements',base:git(work,'rev-parse','HEAD'),needs:[],results:[],calls:[]}
  const run={plan:true,setup:[],checks:[[process.execPath,'-e','process.exit(0)']],instructions:'Shared rules',buildPrompt:'Developer rules',fixPrompt:'Fix rules',reviewPrompt:'Reviewer rules'}
  const roles=[]
  const file=join(work,'schema.sql')
  await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role,prompt,sessionDecision})=>{
    roles.push(role)
    if(role==='plan')return 'Full original plan'
    if(role==='build'){
      assert.match(prompt,/Full original plan/)
      task.session='development'
      fs.writeFileSync(file,'initial')
      return 'Implementation summary'
    }
    if(role==='review'){
      assert.match(prompt,/Full original plan/)
      return roles.length===3?'MAJOR: fix schema.sql\nCRITICAL: preserve ownership\nCHANGES_REQUIRED':'APPROVE'
    }
    assert.equal(task.session,null)
    assert.equal(sessionDecision.reason,'review_fix')
    for(const text of ['Original requirements','Shared rules','Fix rules','MAJOR: fix schema.sql','CRITICAL: preserve ownership'])assert.ok(prompt.includes(text))
    assert.doesNotMatch(prompt,/Developer rules|Full original plan|Reviewer rules|Implement in place/)
    assert.match(prompt,/Previous implementation summary: Implementation summary/)
    assert.match(prompt,/\+initial/)
    task.session='correction'
    if(roles.length===4)throw Object.assign(Error('retry'),{code:'TRANSIENT'})
    assert.equal(fs.readFileSync(file,'utf8'),'initial')
    fs.writeFileSync(file,'corrected')
    return 'Fixed constraint'
  })
  assert.deepEqual(roles,['plan','build','review','fix','fix','review'])
  assert.equal(task.fixAttempts,1)
  assert.equal(task.summary,'Implementation summary\nFixed constraint')
  assert.equal(task.results.length,2)
})

test('only the first build inherits planning and a failed fork retries with the full task and plan',async t=>{
  const work=fs.mkdtempSync(join(tmpdir(),'queue-fork-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  git(work,'commit','--allow-empty','-m','base')
  const task={work,id:'a',prompt:'ORIGINAL_TASK',base:git(work,'rev-parse','HEAD'),needs:[],results:[],calls:[]}
  const run={model:'mock',planPrompt:'PLAN_ONLY',buildPrompt:'BUILD_ONLY',plan:true,setup:[],checks:[[process.execPath,'--version']]}
  const roles=[]
  await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role,prompt,fork,instructions})=>{
    roles.push(role)
    if(role==='build') assert.match(instructions,/Leave full diff review to the independent reviewer/)
    if(role==='plan'){
      task.calls.push({role,model:run.model,session:'ses_plan',success:true})
      return 'SAVED_PLAN'
    }
    if(roles.length===2){
      assert.equal(fork.session,'ses_plan')
      assert.match(fork.prompt,/applied only to the planner/)
      assert.match(fork.prompt,/BUILD_ONLY/)
      assert.match(fork.prompt,/--version/)
      assert.doesNotMatch(fork.prompt,/ORIGINAL_TASK|SAVED_PLAN|PLAN_ONLY/)
      throw Object.assign(Error('Missing session'),{code:'FORK_UNAVAILABLE'})
    }
    assert.equal(fork,undefined)
    assert.match(prompt,/ORIGINAL_TASK/)
    assert.match(prompt,/SAVED_PLAN/)
    if(role==='review') return 'APPROVE'
    fs.writeFileSync(join(work,'change.js'),'// implemented\n')
    return 'Done'
  })
  assert.deepEqual(roles,['plan','build','build','review'])
})
