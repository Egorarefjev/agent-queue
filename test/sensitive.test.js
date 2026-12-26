import { develop } from '../src/workflow.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, snapshot, publish } from '../src/git.js'
import { roleConfig } from '../src/opencode-role.js'
import { opencode } from '../src/opencode.js'
import { diagnostic, toolJournal } from '../src/journal.js'

const file='apps/api/.env.example'
const demo='URL=postgres://user:demo-local-pass@127.0.0.1:5432/db\nAPI_KEY=replace-with-your-key\n'
function repo(t,initial=demo) {
  const work=mkdtempSync(join(tmpdir(),'queue-template-'))
  t.after(()=>rmSync(work,{recursive:true,force:true}))
  git(work,'init','-b','main')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  mkdirSync(join(work,'apps/api'),{recursive:true})
  const write=(text,path=file)=>writeFileSync(join(work,path),text)
  write(initial)
  git(work,'add','.')
  git(work,'commit','-m','base')
  return {work,write,base:git(work,'rev-parse','HEAD')}
}

test('nested template reaches review and publication',t=>{
  const {work,base,write}=repo(t)
  write(demo+'FEATURES=[]\n')
  const tree=snapshot(work,base)
  assert.match(git(work,'diff',base,tree),/\+FEATURES=/)
  git(work,'branch','queue/test')
  const task={work,base,id:'a',prompt:'Update example'}
  publish({repo:work},{branch:'queue/test',tip:base},task,tree,()=>{})
  assert.match(git(work,'show',task.commit+':'+file),/FEATURES=/)
})

test('protected names, private material and credential values fail closed',t=>{
  const {work,base,write}=repo(t)
  for(const name of ['.env','.env.local','.env.production','.env.example.bak','id_rsa','id_ed25519','tls.key','a.pem','a.crt','a.pfx']) {
    write('X=1',name)
    assert.throws(()=>snapshot(work,base),/Sensitive filename/)
    rmSync(join(work,name))
  }
  for(const value of ['TOKEN=actualValue','DB_PASSWORD="actualValue"','URL=postgres://a:actualValue@db/app','# -----BEGIN PRIVATE KEY-----','# ghp_actualValue','OTHER=actualValue123456789012345678901234']) {
    write(value)
    assert.throws(()=>snapshot(work,base,{checkWhitespace:false}),e=>/Blocked/.test(e.message)&&!e.message.includes('actualValue'))
  }
})

test('old side of diff and unsafe resumed worktree are checked',async t=>{
  const task=repo(t,'SECRET=actualValue')
  await assert.rejects(opencode({task,run:{},role:'fix'},['unused']),/Blocked apps/)
  task.write(demo)
  assert.throws(()=>snapshot(task.work,task.base),/Blocked apps/)
})

test('role exceptions are ordered and denials retain no tool payload',()=>{
  for(const role of ['build','fix','review','plan']) {
    const {permission}=roleConfig(process.cwd(),role,true,'2.6.6')
    for(const rules of [permission.read,...(['fix','build'].includes(role)?[permission.edit]:[])]) {
      assert.equal(rules['*.env.*'],'deny')
      assert.equal(rules['*.crt'],'deny')
      assert.equal(rules['.env.example'],'allow')
      assert.ok(Object.keys(rules).indexOf('*/.env.example')>Object.keys(rules).indexOf('*.env.*'))
    }
  }
  const call={}
  toolJournal(call,{tool:'edit',state:{status:'error',input:{filePath:file},error:'Permission denied TOKEN=actualValue'}},process.cwd())
  assert.match(call.denied,/OpenCode denied edit.*\.env.example/)
  assert.doesNotMatch(JSON.stringify(call)+diagnostic('postgres://a:actualValue@db'),/actualValue/)
})

test('unchanged fix explains permission denial before another retry',async t=>{
  const task={...repo(t),id:'a',prompt:'Update template',needs:[],results:[],calls:[]}
  const run={setup:[],checks:[[process.execPath,'-e','process.exit(1)']]}
  const roles=[]
  await assert.rejects(develop({run,task,queue:{tasks:[task]},signal:new AbortController().signal,save(){}},async ({role})=>{
    roles.push(role)
    if(role==='build') task.write(demo+'FLAG=1\n')
    if(role==='fix') {
      const call={role}
      task.calls.push(call)
      toolJournal(call,{tool:'edit',state:{status:'error',input:{filePath:file},error:'Permission denied'}},task.work)
    }
    return 'Done'
  }),/No progress.*OpenCode denied edit.*\.env.example/)
  assert.deepEqual(roles,['build','fix'])
})
