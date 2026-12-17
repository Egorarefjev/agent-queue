import test from 'node:test'
import assert from 'node:assert/strict'
import { opencode } from '../src/opencode.js'

test('OpenCode JSON stream uses stdin and resumes only the developer', async () => {
  const task = {work:process.cwd(),calls:[]}
  const run = {queues:[{tasks:[task]}],model:'mock'}
  const script = `
    const text = require('node:fs').readFileSync(0,'utf8')
    const args = process.argv
    const sessionID = args.includes('--session') ? args[args.indexOf('--session')+1]
      : args.includes('plan') ? 'review' : 'developer'
    const send = (type,part) => console.log(JSON.stringify({type,part,sessionID}))
    send('tool_use',{tool:'read'})
    send('step_finish',{tokens:{input:15,cache:{read:2}}})
    send('text',{text})
  `
  for (const role of ['build','fix','review']) {
    const reply = await opencode({task,run,role,prompt:'hello',save(){}},[process.execPath,'-e',script,'--'])
    assert.equal(reply,'hello')
  }
  assert.deepEqual(task.calls.map(c=>c.session),['developer','developer','review'])
  assert.equal(task.session,'developer')
  assert.equal(task.calls[0].tokens.cacheRead,2)
  assert.equal(task.calls[0].tools['tool:read'],1)
})
