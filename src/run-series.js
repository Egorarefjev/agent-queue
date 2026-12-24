// Only the active run owns the runner lock. Waiting groups are prepared snapshots.
export class RunSeries {
  #waiting = []
  #active

  constructor(execute, persist, notify) {
    this.execute = execute
    this.persist = persist
    this.notify = notify
  }

  get active() { return this.#active }

  #publish() {
    this.notify(this.#waiting.map(({id, queues}) => ({id, names: queues.map(q => q.name)})))
  }

  enqueue(after, run) {
    if (!this.active || this.active.id !== after || this.active.controller.signal.aborted)
      throw Error('Запуск уже сменился или остановлен. Проверьте список ожидания.')
    this.#waiting.push(run)
    this.#publish()
  }

  cancel(id) {
    const index = this.#waiting.findIndex(run => run.id === id)
    if (index < 0) throw Error('Группа уже вышла из списка ожидания')
    this.#waiting.splice(index, 1)
    this.#publish()
  }

  async start(id, retry, format) {
    if (this.active) throw Error('A run is already active')
    try {
      while (true) {
        const controller = new AbortController()
        this.#active = {id, controller}
        const {signal} = controller
        let result
        try {
          result = await this.execute(id, {signal, retry, format})
        } catch (error) {
          if (signal.reason === 'pause') break
          throw error
        }
        if (signal.reason === 'pause') break
        retry = undefined
        if (result.skipped) continue
        if (!this.#waiting.length) return
        if (result.run.queues.some(q => q.tasks.some(t => t.state !== 'completed'))) break
        const next = this.#waiting[0]
        this.persist(next)
        this.#waiting.shift()
        this.#publish()
        id = next.id
        format = undefined
      }
      return this.#waiting.length
    } finally {
      this.#active = undefined
      this.#waiting = []
      this.#publish()
    }
  }
}
