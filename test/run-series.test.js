import test from 'node:test'
import assert from 'node:assert/strict'
import { RunSeries } from '../src/run-series.js'

const group = (id, state='completed') => ({id, queues:[{name:id, tasks:[{state}]}]})

test('groups start in order, cancellation removes only the selected snapshot', async () => {
  const events = []
  let waiting
  const series = new RunSeries(async (id, {retry,format}) => {
    events.push([id,retry,format])
    return {run:group(id)}
  }, run => events.push(run.id), list => { waiting=list })
  const done = series.start('A','task',true)
  for (const id of ['B','C','D']) series.enqueue('A',group(id))
  series.cancel('C')
  assert.deepEqual(waiting.map(g=>g.id),['B','D'])
  assert.throws(()=>series.enqueue('X',group('E')))
  await assert.rejects(series.start('X'))
  await done
  assert.deepEqual(events,[['A','task',true],'B',['B',undefined,undefined],'D',['D',undefined,undefined]])
  assert.deepEqual(waiting,[])
  assert.throws(()=>series.enqueue('A',group('E')))
})

for (const state of ['needs_attention','pending','deferred','pause','error']) {
  test('stop and clear waiting groups on '+state, async () => {
    let waiting
    const series = new RunSeries(async (id,{signal})=>{
      await Promise.resolve()
      signal.throwIfAborted()
      if (state==='error') throw Error('failed')
      return {run:group(id,state)}
    }, ()=>assert.fail('unexpected start'), list=>{waiting=list})
    const done=series.start('A')
    series.enqueue('A',group('B'))
    if (state==='pause') series.active.controller.abort('pause')
    if (state==='error') await assert.rejects(done,/failed/)
    else assert.equal(await done,1)
    assert.deepEqual(waiting,[])
    assert.equal(series.active,undefined)
  })
}

test('skip resumes the current group before evaluating the waiting list', async () => {
  const ids=[]
  const series=new RunSeries(async id=>{
    ids.push(id)
    return ids.length===1 ? {skipped:true} : {run:group(id,'deferred')}
  }, ()=>assert.fail(), ()=>{})
  const done=series.start('A')
  series.enqueue('A',group('B'))
  series.active.controller.abort('skip')
  await done
  assert.deepEqual(ids,['A','A'])
})
