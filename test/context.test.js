import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configuredContext, fixDecision } from '../src/context.js'
import { prepare } from '../src/store.js'

test('model context uses the selected model and the stricter configured limit',t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'queue-context-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'opencode.json')
  fs.writeFileSync(file,JSON.stringify({provider:{local:{models:{'model/a':{limit:{context:262144,input:131072}},b:{limit:{context:32768}}}}}}))
  assert.equal(configuredContext(file,'local/model/a'),131072)
  assert.equal(configuredContext(file,'local/b'),32768)
  assert.equal(configuredContext(file,'other/model/a'),undefined)
  const config={repo:dir,base:'dev',model:'local/model/a',opencodeConfig:file,checks:[['test']],queues:[{name:'q',tasks:[{id:'a',prompt:'Do it'}]}]}
  assert.equal(prepare(config).contextLimit,131072)
  assert.equal(prepare({...config,contextLimit:'262144'}).contextLimit,262144)
  assert.equal(prepare(config).fixContextThreshold,70)
  assert.equal(prepare({...config,fixContextThreshold:'0'}).fixContextThreshold,0)
  assert.throws(()=>prepare({...config,fixContextThreshold:'101'}),/Invalid fix/)
  assert.throws(()=>prepare({...config,contextLimit:'-1'}),/Invalid context/)
})

test('adaptive fix uses last completed developer step, not review or accumulated tokens',()=>{
  const run={contextLimit:1000,fixContextThreshold:70}
  const current={session:'dev',role:'build',success:true,tokens:{total:99000},samples:[{total:950},{total:690}]}
  const task={session:'dev',calls:[current,{session:'review',role:'review',success:true,samples:[{total:900}]}]}
  assert.deepEqual(fixDecision(run,task),{fresh:false,reason:'below_threshold',threshold:70,used:690,limit:1000,percent:69})
  current.samples[1].total=700
  assert.equal(fixDecision(run,task).fresh,true)
  current.stepOpen=true
  assert.equal(fixDecision(run,task).reason,'unknown')
  current.stepOpen=false
  current.samples[1].total=1001
  assert.equal(fixDecision(run,task).reason,'unknown')
  current.samples[1].total=900
  assert.equal(fixDecision({...run,fixContextThreshold:0},task).reason,'disabled')
  assert.equal(fixDecision({},task).reason,'unknown')
  assert.equal(fixDecision(run,{session:null,calls:[]}).reason,'no_session')
})

test('review respects provider input and output limits independently of the context window',async t=>{
  const {inputBudget}=await import('../src/context.js')
  const dir=fs.mkdtempSync(join(tmpdir(),'queue-limits-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const opencodeConfig=join(dir,'config.json')
  fs.writeFileSync(opencodeConfig,JSON.stringify({provider:{local:{models:{
    a:{limit:{context:262144,input:131072,output:8192}},b:{limit:{context:32768,output:4096}}
  }}}}))
  assert.equal(inputBudget({opencodeConfig,model:'local/a',contextLimit:131072,explicitContext:null}),131072)
  assert.equal(inputBudget({opencodeConfig,model:'local/b',contextLimit:32768}),28672)
  assert.equal(inputBudget({opencodeConfig,model:'local/b',contextLimit:262144}),258048)
})
