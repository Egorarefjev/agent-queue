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
  assert.equal(prepare(config).maxFixAttempts,3)
  assert.equal(prepare(config).eslintFix,false)
  assert.equal(prepare({...config,maxFixAttempts:5,eslintFix:true}).maxFixAttempts,5)
  assert.equal(prepare({...config,maxFixAttempts:11}).maxFixAttempts,11)
  assert.throws(()=>prepare({...config,maxFixAttempts:0}),/Invalid fix budget/)
  assert.throws(()=>prepare({...config,preflight:'git --version'}),/Invalid preflight/)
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
  assert.equal(await formatChanges({work,base,commands:[['formatter','{files}']],runCheck(){return 'Exit 1'}}),'Exit 1')
})

test('formatter errors reach fix before requested or final checks',async t=>{
  for(const requested of [false,true]) await t.test('requested='+requested,async t=>{
    const {work,base}=fixture(t)
    const task={work,base,id:'a',prompt:'Implement',needs:[],results:[],calls:[]}
    const formatter=[process.execPath,'-e','const fs=require("node:fs"); if(fs.readFileSync(process.argv[1],"utf8").includes("broken")){console.error("[error] file.js: SyntaxError: await requires async");process.exit(1)}','--','{files}']
    const run={setup:[],checks:[[process.execPath,'-e','process.exit(0)']],format:[formatter]}
    const roles=[]
    await develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async({role,prompt})=>{
      roles.push(role)
      if(role==='build'){
        fs.writeFileSync(join(work,'file.js'),'broken\n')
        return requested?'CHECK 0':'Done'
      }
      if(role==='fix'){
        assert.match(prompt,/SyntaxError: await requires async/)
        fs.writeFileSync(join(work,'file.js'),'fixed\n')
        return 'Fixed'
      }
      return 'APPROVE'
    })
    assert.deepEqual(roles,['build','fix','review'])
    assert.deepEqual(task.results.map(r=>[r.kind,r.code]),[['format:0',1],['format:0',0],['verify:0',0]])
  })
})

test('ESLint auto-fix is opt-in and scoped to changed files in their workspace',async t=>{
  const {work}=fixture(t)
  const cwd=join(work,'apps','web')
  fs.mkdirSync(cwd,{recursive:true})
  fs.writeFileSync(join(cwd,'eslint.config.js'),'export default []\n')
  fs.writeFileSync(join(cwd,'existing.js'),'unchanged\n')
  fs.writeFileSync(join(work,'.gitignore'),'node_modules/\n')
  git(work,'add','-A')
  git(work,'commit','-m','configs')
  const base=git(work,'rev-parse','HEAD')
  const pkg=join(work,'node_modules','eslint')
  fs.mkdirSync(join(pkg,'bin'),{recursive:true})
  fs.writeFileSync(join(pkg,'package.json'),'{"name":"eslint"}')
  fs.writeFileSync(join(pkg,'bin','eslint.js'),'')
  fs.writeFileSync(join(cwd,'new.js'),'new\n')
  fs.writeFileSync(join(cwd,'notes.md'),'notes\n')
  const calls=[]
  const runCheck=(args,kind,dir)=>{calls.push({args,kind,dir});return null}
  await formatChanges({work,base,runCheck})
  assert.equal(calls.length,0)
  await formatChanges({work,base,eslintFix:true,runCheck})
  assert.equal(calls.length,1)
  assert.equal(calls[0].dir,cwd)
  assert.equal(calls[0].kind,'format:eslint')
  assert.deepEqual(calls[0].args,['node',join(pkg,'bin','eslint.js'),'--fix','--no-warn-ignored','--','./new.js'])
})

test('failed formatter still cannot change unrelated files',async t=>{
  const {work,base}=fixture(t)
  fs.writeFileSync(join(work,'new.js'),'new\n')
  await assert.rejects(formatChanges({work,base,commands:[['formatter','{files}']],runCheck(){
    fs.writeFileSync(join(work,'untouched.js'),'unexpected\n')
    return 'Exit 1'
  }}),/outside the task/)
})

test('review corrections receive original spacing and actual formatter changes, excluding unrelated patches',async t=>{
  const {work,base}=fixture(t)
  const task={work,base,id:'a',prompt:'Update docs',needs:[],results:[],calls:[]}
  const formatter=[process.execPath,'-e',`const fs=require('node:fs');const file='untouched.js'
    if(fs.readFileSync(file,'utf8')==='updated\\n')fs.writeFileSync(file,'updated    table\\n')`,'--','{files}']
  const run={setup:[],checks:[],format:[formatter]}
  let fixed=false
  await develop({task,run,queue:{tasks:[task]},save(){},signal:new AbortController().signal},async ({role,prompt})=>{
    if(role==='build'){
      fs.writeFileSync(join(work,'untouched.js'),'updated\n')
      fs.writeFileSync(join(work,'extra.js'),'unrelated content\n')
      return 'Updated documentation'
    }
    if(role==='review'){
      if(fixed) return 'APPROVE'
      assert.match(prompt,/configured formatter: \["untouched.js"\]/)
      return 'Checked extra.js\nMAJOR: untouched.js formatting\nCHANGES_REQUIRED'
    }
    assert.equal(role,'fix')
    assert.match(prompt,/-unchanged\n\+updated    table/)
    assert.match(prompt,/extra.js/)
    assert.doesNotMatch(prompt,/unrelated content/)
    fs.writeFileSync(join(work,'untouched.js'),'updated table\n')
    fixed=true
    return 'Fixed'
  })
  assert.ok(fixed)
})
