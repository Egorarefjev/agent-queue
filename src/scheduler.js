// The executor must stop the worker and preserve its changes before deferring.
const transitions = {
  pending: { start: 'running', skip: 'deferred' },
  running: { complete: 'completed', fail: 'needs_attention', skip: 'deferred' },
  needs_attention: { retry: 'pending', skip: 'deferred' },
  deferred: { retry: 'pending' },
  completed: {},
}

export function createRun(tasks) {
  if (!Array.isArray(tasks) || !tasks.length) throw Error('Expected tasks')
  const ids = new Set()
  const run = tasks.map(({ id, needs = [] }) => {
    if (typeof id !== 'string' || !id.trim() || ids.has(id)) {
      throw Error('Invalid or duplicate task ID')
    }
    ids.add(id)
    if (!Array.isArray(needs)) throw Error('Expected a dependency list')
    return { id, needs: [...new Set(needs)], state: 'pending' }
  })

  const graph = new Map(run.map(task => [task.id, task.needs]))
  const visiting = new Set()
  const visited = new Set()
  function visit(id) {
    if (!graph.has(id)) throw Error('Unknown dependency: ' + id)
    if (visiting.has(id)) throw Error('Dependency cycle at ' + id)
    if (visited.has(id)) return
    visiting.add(id)
    graph.get(id).forEach(visit)
    visiting.delete(id)
    visited.add(id)
  }
  ids.forEach(visit)
  return Object.freeze(run.map(task => {
    Object.freeze(task.needs)
    return Object.freeze(task)
  }))
}

export function schedule(run) {
  const running = run.find(task => task.state === 'running')
  if (running) return { status: 'running', id: running.id }

  const done = new Set(run.filter(task => task.state === 'completed').map(task => task.id))
  if (done.size === run.length) return { status: 'completed' }
  const next = run.find(task =>
    task.state === 'pending' && task.needs.every(id => done.has(id))
  )
  return next ? { status: 'ready', id: next.id } : { status: 'needs_attention' }
}

export function transition(run, id, action) {
  const task = run.find(item => item.id === id)
  if (!task || !Object.hasOwn(transitions[task.state], action)) {
    throw Error('Invalid task transition')
  }
  if (action === 'start') {
    const next = schedule(run)
    if (next.status !== 'ready' || next.id !== id) throw Error('Task is not ready')
  }
  const state = transitions[task.state][action]
  return Object.freeze(run.map(item =>
    item === task ? Object.freeze({ ...item, state }) : item
  ))
}
