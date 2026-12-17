import test from 'node:test'
import assert from 'node:assert/strict'
import { createRun, schedule, transition } from '../src/scheduler.js'

test('skip preserves dependencies while unrelated tasks run', () => {
  let run = createRun([
    { id: 'api' },
    { id: 'ui', needs: ['api'] },
    { id: 'badge', needs: ['ui'] },
    { id: 'search' },
    { id: 'sort', needs: ['search'] },
  ])
  function apply(id, ...actions) {
    for (const action of actions) run = transition(run, id, action)
  }
  apply('api', 'start', 'complete')
  apply('ui', 'start', 'fail', 'skip')
  assert.deepEqual(schedule(run), { status: 'ready', id: 'search' })
  assert.throws(() => apply('badge', 'start'), /not ready/)
  apply('search', 'start', 'complete')
  apply('sort', 'start', 'complete')
  assert.deepEqual(schedule(run), { status: 'needs_attention' })
  apply('ui', 'retry', 'start', 'complete')
  apply('badge', 'start', 'complete')
  assert.deepEqual(schedule(run), { status: 'completed' })
})

test('failure alone allows independent work and never satisfies a prerequisite', () => {
  let run = createRun([{ id: 'join', needs: ['a', 'b'] }, { id: 'a' }, { id: 'b' }])
  run = transition(run, 'a', 'start')
  assert.throws(() => transition(run, 'b', 'start'), /not ready/)
  run = transition(run, 'a', 'fail')
  assert.equal(schedule(run).id, 'b')
  run = transition(transition(run, 'b', 'start'), 'b', 'complete')
  assert.equal(schedule(run).status, 'needs_attention')
  assert.throws(() => transition(run, 'b', 'skip'), /Invalid/)
})

test('skipping active work does not mutate the prior snapshot', () => {
  const active = transition(createRun([{ id: 'a' }, { id: 'b' }]), 'a', 'start')
  assert.equal(schedule(transition(active, 'a', 'skip')).id, 'b')
  assert.equal(schedule(active).status, 'running')
})

test('invalid graphs fail before dispatch', () => {
  assert.throws(() => createRun([{ id: 'a' }, { id: 'a' }]), /duplicate/)
  assert.throws(() => createRun([{ id: 'a', needs: ['b'] }]), /Unknown/)
  assert.throws(() => createRun([{ id: 'a', needs: ['b'] }, { id: 'b', needs: ['a'] }]), /cycle/)
})
