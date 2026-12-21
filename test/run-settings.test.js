import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { prepare, save, read } from '../src/store.js'
import { updateRunSettings, runView, removeRunSettings } from '../src/run-settings.js'

test('run settings persist separately from stale progress, validate changes and isolate queues',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'queue-settings-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const settings={repo:root,base:'dev',model:'old/model',checks:[['npm','test']],contextLimit:'1024'}
  const run=prepare({...settings,queues:[{name:'a',tasks:[{id:'a',prompt:'A'}]},{name:'b',tasks:[{id:'b',prompt:'B'}]}]})
  const file=join(root,run.id+'.json')
  save(file,run)
  const stale=read(file)
  assert.equal(updateRunSettings(root,run.id,0,{polystrataPort:'8080'}).queues[0].settings.polystrataPort,8080)
  assert.equal(updateRunSettings(root,run.id,0,{polystrataPort:''}).queues[0].settings.polystrataPort,null)
  assert.throws(()=>updateRunSettings(root,run.id,0,{repo:join(root,'other')}),/Immutable/)
  assert.throws(()=>updateRunSettings(root,run.id,0,{base:'main'}),/Immutable/)
  assert.throws(()=>updateRunSettings(root,run.id,0,{checks:[]}),/check/)
  assert.throws(()=>updateRunSettings(root,run.id,0,{maxFixAttempts:1.5}),/budget/)
  assert.throws(()=>updateRunSettings(root,run.id,0,{idleTimeout:-1}),/timeout/)
  updateRunSettings(root,run.id,0,{model:'new/model',maxFixAttempts:5,contextLimit:'',commandTimeout:1000})
  stale.queues[0].tasks[0].state='completed'
  stale.queues[0].tasks[0].commit='abc'
  save(file,stale)
  const overrides=read(join(root,run.id+'.settings.json'))[run.queues[0].branch]
  assert.equal(Object.hasOwn(overrides,'checks'),false)
  assert.equal(Object.hasOwn(overrides,'repo'),false)
  const view=runView(root,read(file))
  assert.equal(view.queues[0].settings.model,'new/model')
  assert.equal(view.queues[0].settings.maxFixAttempts,5)
  assert.equal(view.queues[0].settings.contextLimit,null)
  assert.equal(view.queues[0].settings.commandTimeout,1000)
  assert.equal(view.queues[1].settings.model,'old/model')
  assert.equal(view.queues[0].tasks[0].commit,'abc')
  updateRunSettings(root,run.id,0,{maxFixAttempts:6})
  assert.equal(runView(root,read(file)).queues[0].settings.model,'new/model')
  const prompts={instructions:'Global',planPrompt:'Plan',buildPrompt:'Build',fixPrompt:'Fix',reviewPrompt:'Review'}
  updateRunSettings(root,run.id,0,prompts)
  const restored=runView(root,read(file))
  for(const [key,value] of Object.entries(prompts)) {
    assert.equal(restored.queues[0].settings[key],value)
    assert.equal(restored.queues[1].settings[key],undefined)
  }
  assert.equal(updateRunSettings(root,run.id,0,{instructions:''}).queues[0].settings.instructions,null)
  assert.throws(()=>updateRunSettings(root,run.id,0,{planPrompt:123}),/Invalid prompt/)
  removeRunSettings(root,run.id)
  assert.equal(runView(root,read(file)).queues[0].settings.model,'old/model')
})
