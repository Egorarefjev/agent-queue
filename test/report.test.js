import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { renderReport, writeRunReport, renderPullRequest, reportDirectory } from '../src/report.js'

test('local report keeps per-task notes, check outcomes and commit without secrets',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'queue-report-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const run={id:'12345678-1234-1234-1234-123456789abc',reportDirectory:join(root,'reports'),createdAt:Date.UTC(2026,11,18),repo:'project',model:'test/model',checks:[['npm','test']],queues:[{name:'night',branch:'queue/test',tasks:[
    {id:'a',state:'completed',commit:'abc',summary:'Implemented',results:[{kind:'verify:0',code:0}],reviews:[{verdict:'APPROVE',tree:'abcdef123456',notes:'Optional: improve coverage. token=secret'}]},
    {id:'b',state:'needs_attention',error:'Ambiguous review verdict'},
  ]}]}
  const file=writeRunReport(run)
  assert.equal(file,join(root,'reports','2026-12-18 — project — night — 12345678.md'))
  const report=fs.readFileSync(file,'utf8')
  assert.match(report,/### a/)
  assert.match(report,/Optional: improve coverage/)
  assert.match(report,/npm test: Успешно/)
  assert.match(report,/### b/)
  assert.match(report,/Ambiguous review verdict/)
  assert.doesNotMatch(report,/token=secret/)
  run.queues[0].tasks[1].state='completed'
  delete run.queues[0].tasks[1].error
  assert.equal(writeRunReport(run),file)
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/Ambiguous review verdict/)
})

test('PR description is for one queue and omits local diagnostic and unfinished summaries',()=>{
  const text=renderPullRequest({tasks:[
    {id:'done',state:'completed',commit:'abc',summary:'Implemented token=secret',results:[{kind:'verify:0',code:1,detail:'private path'},{kind:'verify:0',code:0,command:'npm test'}]},
    {id:'waiting',state:'needs_attention',summary:'unfinished summary',error:'private failure'},
  ]})
  assert.match(text,/Implemented token=\[redacted\]/)
  assert.match(text,/npm test — успешно/)
  assert.match(text,/waiting: Нужно исправить/)
  assert.doesNotMatch(text,/private|unfinished summary|token=secret|ошибка/)
})

test('report path defaults beside the app and rejects paths inside worktrees',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'queue-report-location-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  assert.equal(reportDirectory({}),join(import.meta.dirname,'../reports'))
  const run={id:'12345678-1234-1234-1234-123456789abc',repo:join(root,'repo'),workDirectory:join(root,'work'),reportDirectory:join(root,'work','reports'),queues:[{name:'bad',tasks:[]}]}
  assert.throws(()=>writeRunReport(run),/outside worktrees/)
})

test('report separates developer calls and session counts without guessing missing data',()=>{
  const calls=[{role:'build',ms:15000,lastEditMs:3000,lookupsAfterEdit:4,tokens:{output:100},compactions:{count:2}},
    {role:'fix',ms:2000,tokens:{reasoning:0}}]
  const report=renderReport({queues:[{tasks:[{id:'one',calls}]}]})
  assert.match(report,/№1 build · 15 с · output 100 · сжатий в сессии 2 · после последней правки 12 с, чтений и поисков 4/)
  assert.match(report,/№2 fix · 2 с · reasoning 0\n/)
})
