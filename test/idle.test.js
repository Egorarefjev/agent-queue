import test from 'node:test'
import assert from 'node:assert/strict'
import { execute } from '../src/process.js'

test('silent child timeout is distinct from the total deadline',async()=>{
  const cmd=[process.execPath,'-e','setInterval(()=>{},1000)']
  await assert.rejects(execute(process.cwd(),cmd,{idle:100}),{code:'IDLE_TIMEOUT'})
  await assert.rejects(execute(process.cwd(),cmd,{timeout:100}),/Process time limit exceeded/)
})
