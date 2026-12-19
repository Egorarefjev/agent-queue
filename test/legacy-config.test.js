import test from 'node:test'
import assert from 'node:assert/strict'
import { importLegacyConfig } from '../src/legacy-config.js'

test('imports old queue settings and exact multi-argument checks, ignoring arbitrary environment and tasks',()=>{
  const checks = [['node','-e','const x = "a b"\nconsole.log(x)'],['npm','run','check']]
  const result = importLegacyConfig({
    repo:'F:/Kladit',base:'feature/pool-q08-q12',model:'polystrata/mock',
    cli:'G:/AI/OpenCode/opencode.cmd',env:{
      OPENCODE_CONFIG:'G:/AI/Benchmarks/Calculator-q6/opencode.json',XDG_DATA_HOME:'G:/AI/OpenCode-data',SECRET:'private'
    },
    checks,setup:[['npm','ci','--no-audit']],queues:[{name:'old'}],push:true
  })
  assert.deepEqual(result,{
    repo:'F:/Kladit',base:'feature/pool-q08-q12',model:'polystrata/mock',
    opencodeExecutable:'G:/AI/OpenCode/opencode.cmd',opencodeConfig:'G:/AI/Benchmarks/Calculator-q6/opencode.json',
    opencodeData:'G:/AI/OpenCode-data',setup:'["npm","ci","--no-audit"]',
    checks:checks.map(cmd=>JSON.stringify(cmd)).join('\n')
  })
  assert.deepEqual(result.checks.split('\n').map(JSON.parse),checks)
  assert.throws(()=>importLegacyConfig({checks:[['npm',42]]}),/Некорректные/)
})

test('import preserves context, prompts, timeouts and the selected fix budget',()=>{
  const values={contextLimit:262144,maxFixAttempts:15,agentTimeout:0,fixContextThreshold:0,reviewPrompt:'Read contracts'}
  assert.deepEqual(importLegacyConfig(values),Object.fromEntries(Object.entries(values).map(([k,v])=>[k,String(v)])))
})
