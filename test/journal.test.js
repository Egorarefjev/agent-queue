import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { diagnostic, recordJournal, toolJournal } from '../src/journal.js'

test('journal records safe tool metadata, errors and bounded tail only',()=>{
  const call={}
  const work=process.cwd()
  toolJournal(call,{tool:'edit',state:{input:{filePath:join(work,'src','file.js'),text:'secret contents'},output:'raw source'}},work,10)
  toolJournal(call,{tool:'read',state:{input:{filePath:join(work,'.env')},status:'error',error:'token=abc'}},work,11)
  assert.equal(call.journal[0].file,join('src','file.js'))
  assert.equal(call.journal[1].file,undefined)
  assert.equal(call.journal[1].error,'token=[redacted]')
  assert.doesNotMatch(JSON.stringify(call),/secret contents|raw source|abc/)
  for(let i=0;i<200;i++) recordJournal(call,{kind:'tool',name:'read',at:i})
  assert.equal(call.journal.length,200)
  assert.equal(call.journalDropped,2)
  assert.doesNotMatch(diagnostic('Bearer abc https://a:b@example.com sk-1234'),/abc|a:b|sk-1234/)
})
