import test from 'node:test'
import assert from 'node:assert/strict'
import { reloadModel, localPort } from '../src/polystrata.js'

const run={polystrataPort:8080}
const health={service:'strata',loaded:true,model:'Qwen'}
const signal=new AbortController().signal
const noop=()=>{}
test('reload only an opted-in local Strata server and check readiness',async()=>{
  for(const port of ['-1','8080/path','65536','localhost']) assert.throws(()=>localPort(port))
  await assert.rejects(reloadModel({},signal,noop),/порт/)
  const responses=[health,{status:'unloaded'},{status:'loaded'},health]
  const calls=[]
  await reloadModel(run,signal,noop,async (url,options)=>{
    calls.push(url)
    assert.equal(options.redirect,'error')
    if(options.method==='POST')assert.deepEqual(JSON.parse(options.body),{model:'Qwen'})
    return Response.json(responses.shift())
  })
  assert.deepEqual(calls,['/health','/v1/unload','/v1/load','/health'].map(p=>'http://127.0.0.1:8080'+p))
})
test('reject wrong server, busy engine, changed model and cancellation',async()=>{
  for(const replies of [[{}],[health,{status:'busy'}],[{...health,loaded:false},{status:'loaded'},{...health,model:'other'}]]){
    await assert.rejects(reloadModel(run,signal,noop,async()=>Response.json(replies.shift())),/CUDA OOM/)
    assert.equal(replies.length,0)
  }
  await assert.rejects(reloadModel(run,AbortSignal.abort(),noop),{name:'AbortError'})
})
