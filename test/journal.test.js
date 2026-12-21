import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { checkDiagnostics, diagnostic, recordJournal, toolJournal } from '../src/journal.js'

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

test('check excerpts remain bounded and redact secrets',async()=>{
  const {checkDiagnostics}=await import('../src/journal.js')
  const capture=checkDiagnostics()
  capture.add('✖ first failure password=private')
  capture.add('AssertionError: unique assertion')
  for(let i=0;i<1000;i++)capture.add('✔ unrelated success')
  for(let i=0;i<100;i++)capture.add('Error: '+i+' '+ 'x'.repeat(500))
  capture.add('✖ last failing assertion')
  const result=capture.finish('✔ successful test')
  assert.match(result,/unique assertion/)
  assert.match(result,/last failing assertion/)
  assert.match(result,/omitted/)
  assert.doesNotMatch(result,/private/)
  assert.ok(result.length<17000)
})

test('full failed command capture keeps ordinary lines and bounds noisy output',async()=>{
  const {checkDiagnostics}=await import('../src/journal.js')
  const capture=checkDiagnostics()
  capture.add('beginning of output')
  capture.add('password=private')
  capture.add('middle line not recognized as an error')
  assert.match(capture.full(),/middle line/)
  assert.doesNotMatch(capture.full(),/private/)
  for(let i=0;i<1000;i++)capture.add('x'.repeat(100))
  capture.add('end of output')
  const result=capture.full()
  assert.match(result,/beginning of output/)
  assert.match(result,/end of output/)
  assert.match(result,/omitted/)
  assert.ok(result.length<65000)
})

test('skill journal records only the identifier and observed completion',()=>{
  const call={}
  for(const input of [{id:'golang-pro'},{name:'code-review'}]) {
    toolJournal(call,{tool:'skill',state:{status:'completed',input,output:'private body'}},process.cwd())
  }
  toolJournal(call,{tool:'skill',state:{status:'error',input:{name:'broken'},error:'missing'}},process.cwd())
  assert.deepEqual(call.journal.map(e=>e.skill),['golang-pro','code-review','broken'])
  assert.deepEqual(call.journal.map(e=>e.loaded),[true,true,undefined])
  assert.equal(call.journal[2].failed,true)
  assert.doesNotMatch(JSON.stringify(call),/private body/)
})

test('large context retains mid-stream diagnostics beyond the old capture limit',()=>{
  const capture=checkDiagnostics(262144)
  capture.add('a'.repeat(70000))
  capture.add('contract mismatch password=private')
  capture.add('z'.repeat(70000))
  assert.equal(capture.truncated,false)
  assert.match(capture.full(),/contract mismatch/)
  assert.doesNotMatch(capture.full(),/private/)
})

test('read telemetry stores requested range and byte count without file content',()=>{
  const call={}
  toolJournal(call,{tool:'read',state:{input:{filePath:'a.js',offset:20,limit:10},output:'тест'}},process.cwd(),1)
  assert.deepEqual(call.journal[0],{at:1,kind:'tool',name:'read',file:'a.js',offset:20,limit:10,outputBytes:8})
})

test('search scope distinguishes root, missing and external paths without storing private paths',()=>{
  const call={}
  for(const path of ['.',undefined,'../private','.env']) toolJournal(call,{tool:'glob',state:{input:{path}}},process.cwd())
  toolJournal(call,{tool:'read',state:{status:'error',error:'Permission denied: external_directory /private'}},process.cwd())
  assert.deepEqual(call.journal.map(e=>e.scope),['root','unspecified','external','hidden','external'])
  assert.doesNotMatch(JSON.stringify(call),/private|\.env/)
})
