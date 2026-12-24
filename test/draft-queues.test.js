import test from 'node:test'
import assert from 'node:assert/strict'
import { prepare } from '../src/store.js'
import { completedMatch, restoreQueue } from '../desktop/draft-queues.js'

const settings={repo:process.cwd(),base:'dev',model:'fake',checks:[['node','--test']]}
const draft={draftId:crypto.randomUUID(),name:'Batch',profile:'A',tasks:[
  {id:'a',prompt:'first',after:''},{id:'b',prompt:'second',after:'a'},
]}
const [queue]=prepare({queues:[{...draft,settings,tasks:[draft.tasks[0],{...draft.tasks[1],needs:['a']}]}]}).queues
queue.tasks.forEach(t=>t.state='completed')

test('only the matching completed draft leaves the editor',()=>{
  assert.ok(completedMatch(draft,queue,settings))
  for(const change of [{draftId:'other'},{name:'different'},{profile:'B'},{tasks:[]}])
    assert.ok(!completedMatch({...draft,...change},queue,settings))
  for(const change of [{after:''},{id:'c'},{prompt:'edited'}])
    assert.ok(!completedMatch({...draft,tasks:[draft.tasks[0],{...draft.tasks[1],...change}]},queue,settings))
  for(const state of ['pending','running','deferred','needs_attention'])
    assert.ok(!completedMatch(draft,{...queue,tasks:[queue.tasks[0],{...queue.tasks[1],state}]},settings))
  assert.ok(!completedMatch(draft,queue,{...settings,base:'main'}))
})

test('restore creates an independent unselected draft without execution data',()=>{
  const restored=restoreQueue(queue)
  assert.notEqual(restored.draftId,draft.draftId)
  assert.deepEqual(restored,{...draft,draftId:restored.draftId,selected:false})
  assert.ok(!completedMatch(restored,queue,settings))
})
