import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { writeRunReport } from '../src/report.js'

test('local report keeps per-task notes, check outcomes and commit without secrets',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'queue-report-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const run={id:'12345678-1234-1234-1234-123456789abc',repo:'project',model:'test/model',checks:[['npm','test']],queues:[{name:'night',branch:'queue/test',tasks:[
    {id:'a',state:'completed',commit:'abc',summary:'Implemented',results:[{kind:'verify:0',code:0}],reviews:[{verdict:'APPROVE',tree:'abcdef123456',notes:'Optional: improve coverage. token=secret'}]},
    {id:'b',state:'needs_attention',error:'Ambiguous review verdict'},
  ]}]}
  const file=writeRunReport(root,run)
  assert.equal(file,join(root,'reports',run.id+'.md'))
  const report=fs.readFileSync(file,'utf8')
  assert.match(report,/### a/)
  assert.match(report,/Optional: improve coverage/)
  assert.match(report,/npm test: Успешно/)
  assert.match(report,/### b/)
  assert.match(report,/Ambiguous review verdict/)
  assert.doesNotMatch(report,/token=secret/)
  run.queues[0].tasks[1].state='completed'
  delete run.queues[0].tasks[1].error
  writeRunReport(root,run)
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/Ambiguous review verdict/)
})
