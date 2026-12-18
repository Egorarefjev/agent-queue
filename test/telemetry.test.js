import test from 'node:test'
import assert from 'node:assert/strict'
import { startPhase, finishPhase, recoverPhase, recordStep } from '../src/telemetry.js'

test('phase durations exclude time between interrupted attempts',()=>{
  const task={calls:[],results:[]}
  startPhase(task,'prepare',100)
  startPhase(task,'plan',200)
  startPhase(task,'plan',250)
  task.calls.push({started:200,lastOutputAt:350})
  recoverPhase(task)
  startPhase(task,'build',1000)
  finishPhase(task,1200)
  assert.deepEqual(task.timeline,[
    {name:'prepare',started:100,finished:200},
    {name:'plan',started:200,finished:350},
    {name:'build',started:1000,finished:1200},
  ])
})

test('step samples preserve individual and cumulative token counts separately',()=>{
  const call={steps:1,tokens:{}}
  recordStep(call,{tokens:{input:10,output:5,cache:{read:100,write:0}}},100)
  call.steps++
  recordStep(call,{tokens:{input:20,output:7,cache:{read:200},invalid:-2}},200)
  assert.deepEqual(call.tokens,{input:30,output:12,cacheRead:300,cacheWrite:0})
  assert.deepEqual(call.samples,[
    {at:100,step:1,input:10,output:5,cacheRead:100,cacheWrite:0},
    {at:200,step:2,input:20,output:7,cacheRead:200},
  ])
})
