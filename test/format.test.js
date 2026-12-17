import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { formatChanges, validateFormat } from '../src/format.js'
import { git } from '../src/git.js'
import { develop } from '../src/workflow.js'
import { prepare } from '../src/store.js'

function fixture(t) {
  const work=fs.mkdtempSync(join(tmpdir(),'queue-format-'))
  t.after(()=>fs.rmSync(work,{recursive:true,force:true,maxRetries:5}))
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  fs.writeFileSync(join(work,'untouched.js'),'unchanged\n')
  git(work,'add','-A')
  git(work,'commit','-m','base')
  return {work,base:git(work,'rev-parse','HEAD')}
}

test('format command requires a single filename placeholder and is opt-in',t=>{
  const {work}=fixture(t)
  assert.deepEqual(validateFormat(),[])
  assert.throws(()=>validateFormat([['prettier','--write','.']]),/exactly one/)
  assert.throws(()=>validateFormat([['prettier','{files}','{files}']]),/exactly one/)
  assert.throws(()=>validateFormat([['{files}']]),/exactly one/)
  const config={repo:work,base:'dev',model:'test/model',checks:[['test']],queues:[{name:'q',tasks:[{id:'a',prompt:'Do it'}]}]}
  assert.deepEqual(prepare(config).format,[])
  assert.deepEqual(prepare({...config,format:[['prettier','{files}']]}).format,[['prettier','{files}']])
})

test('formatting changed files runs before requested checks and final snapshot/review',async t=>{
  const {work,base}=fixture(t)
  const task={work,base,id:'a',prompt:'Make the change',needs:[],results:[],calls:[]}
  const formatter=[process.execPath,'-e','const fs=require("node:fs"); for(const f of process.argv.slice(1)) fs.writeFileSync(f,fs.readFileSync(f,"utf8").trimEnd()+"\\n")','--','{files}']
  const check=[process.execPath,'-e','const fs=require("node:fs"); if(fs.readFileSync("changed file.js","utf8")!=="good\\n") process.exit(1)']
  const run={setup:[],checks:[check],format:[formatter]}
  const roles=[]
  const tree=await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async({role,prompt})=>{
    roles.push(role)
    if(role==='build'){
      fs.writeFileSync(join(work,'changed file.js'),'good  \n')
      assert.match(prompt,/automatically formats/)
      return 'CHECK 0'
    }
    if(role==='fix'){
      assert.match(prompt,/Check passed/)
      fs.writeFileSync(join(work,'changed file.js'),'good  \n')
      return 'Done'
    }
    assert.equal(fs.readFileSync(join(work,'changed file.js'),'utf8'),'good\n')
    assert.match(prompt,/changed file.js/)
    return 'APPROVE'
  })
  assert.ok(tree)
  assert.deepEqual(roles,['build','fix','review'])
  assert.deepEqual(task.results.map(r=>[r.kind,r.code]),[['format:0',0],['requested:0',0],['format:0',0],['verify:0',0]])
  assert.equal(fs.readFileSync(join(work,'untouched.js'),'utf8'),'unchanged\n')
})

test('formatter refuses unrelated changes and failures',async t=>{
  const {work,base}=fixture(t)
  fs.writeFileSync(join(work,'changed file.js'),'good\n')
  await assert.rejects(formatChanges({work,base,commands:[['formatter','{files}']],runCheck(args){
    assert.deepEqual(args,['formatter','./changed file.js'])
    fs.writeFileSync(join(work,'untouched.js'),'unexpected\n')
  }}),/outside the task/)
  fs.writeFileSync(join(work,'untouched.js'),'unchanged\n')
  await assert.rejects(formatChanges({work,base,commands:[['formatter','{files}']],runCheck(){return 'Exit 1'}}),/Formatting failed/)
})
