import test from 'node:test'
import assert from 'node:assert/strict'
import { guidance, handoff } from '../src/guidance.js'
import { recordFirstEdit } from '../src/telemetry.js'

test('saved plans replace broad research only for implementation and fixes',()=>{
  const planned={plan:'Update the route'}
  for(const role of ['build','fix']) {
    assert.deepEqual(guidance(role,planned).ids,['planned-implementation','checks'])
    assert.match(guidance(role,planned).text,/Never install packages/)
    for(const plan of [undefined,'  ']) assert.ok(guidance(role,{plan}).ids.includes('solution-research'))
  }
  assert.ok(guidance('plan',planned).ids.includes('solution-research'))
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
  const send=(tool,at,status='completed')=>recordFirstEdit(call,{tool,state:{status}},at)
  send('read',110)
  send('write',120,'error')
  send('serena_find_symbol',130)
  send('apply_patch',140)
  send('grep',150)
  send('edit',160)
  assert.equal(call.firstEditMs,40)
  assert.equal(call.lookupsBeforeEdit,2)
})
