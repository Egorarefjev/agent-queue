import test from 'node:test'
import assert from 'node:assert/strict'
import { guidance, handoff } from '../src/guidance.js'
import { recordEditProgress, recordStep } from '../src/telemetry.js'

test('only planned builds use planned implementation, fixes always diagnose',()=>{
  const planned={plan:'Update the route'}
  assert.deepEqual(guidance('build',planned).ids,['planned-implementation','checks'])
  for(const plan of [undefined,'  ',planned.plan]) {
    const fix=guidance('fix',{plan})
    assert.deepEqual(fix.ids,['correction','checks'])
    assert.match(fix.text,/Never install packages/)
    if(!plan?.trim()) assert.ok(guidance('build',{plan}).ids.includes('solution-research'))
  }
  assert.ok(guidance('plan',planned).ids.includes('solution-research'))
  assert.match(guidance('plan',planned).text,/affected documentation/)
  assert.deepEqual(guidance('review',planned).ids,['review','impact'])
})

test('handoff excludes duplicates, failed reads, tools and dependency sources',()=>{
  const paths=['old','one','two','three','four','four','node_modules/pkg/main.js','src\\route.js','.agents/skills/x']
  const journal=paths.map(file=>({name:'read',file}))
  journal.push({name:'read',file:'missing',failed:true})
  const text=handoff({plan:'Change src/route.js',calls:[{role:'plan',success:true,journal}]})
  assert.ok(text.endsWith('["one","two","three","four"]'))
})

test('measure successful lookups only until first completed edit in a developer call',()=>{
  const call={role:'build',started:100}
  const send=(tool,at,status='completed')=>recordEditProgress(call,{tool,state:{status}},at)
  send('read',110)
  send('write',120,'error')
  send('serena_find_symbol',130)
  send('apply_patch',140)
  send('grep',150)
  send('edit',160)
  assert.equal(call.firstEditMs,40)
  send("read",170)
  send("edit",180,"error")
  assert.equal(call.lastEditMs,60)
  assert.equal(call.lookupsAfterEdit,1)
  assert.equal(call.lookupsBeforeEdit,2)
})

test('handoff adds precise planner lookups even for files named in the plan',()=>{
  const journal=[{name:'read',file:'src/jobs.js',offset:244,limit:12},{name:'serena_find_symbol',file:'src/jobs.js',symbol:'submitJob'}]
  const text=handoff({plan:'src/jobs.js',calls:[{role:'plan',success:true,journal}]})
  assert.match(text,/jobs.js:244 .*12/)
  assert.match(text,/submitJob/)
})

test('step timings require a matching start event',()=>{
  const call={steps:1,tokens:{},stepStartedAt:100}
  recordStep(call,{},230)
  call.steps++
  recordStep(call,{},250)
  assert.equal(call.samples[0].ms,130)
  assert.equal(call.samples[1].ms,undefined)
})
