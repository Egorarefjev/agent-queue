import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { listProfiles, saveProfile, deleteProfile } from '../src/profiles.js'

test('profiles isolate settings from tasks and support explicit update and deletion',t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'queue-profiles-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'profiles.json')
  assert.deepEqual(listProfiles(file),[])
  const settings={model:'local/model',repo:dir,checks:'npm test',plan:true,contextLimit:'262144',fixContextThreshold:'70',maxFixAttempts:'5',preflight:'git --version',eslintFix:true,queues:[{tasks:[{prompt:'private'}]}],env:{secret:'private'}}
  saveProfile(file,{name:'Kladit',settings})
  assert.deepEqual(listProfiles(file),[{name:'Kladit',settings:{model:'local/model',repo:dir,checks:'npm test',plan:true,contextLimit:'262144',fixContextThreshold:'70',maxFixAttempts:'5',preflight:'git --version',eslintFix:true}}])
  assert.throws(()=>saveProfile(file,{name:'Kladit',settings}),/существует/)
  saveProfile(file,{name:'Kladit',settings:{model:'new'},replace:true})
  saveProfile(file,{name:'Other',settings})
  assert.deepEqual(deleteProfile(file,'Other'),[{name:'Kladit',settings:{model:'new'}}])
})
