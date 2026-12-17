import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRun } from './scheduler.js'

export function save(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600, flush: true })
  fs.renameSync(tmp, file)
}

export const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))

export const defaultWorkDirectory = path.resolve(import.meta.dirname,'../worktrees')

export function prepare(config) {
  const { repo, base, queues, model, checks, push = false, chain = false } = config
  if (!path.isAbsolute(repo) || !base || base.startsWith('-') || !model?.trim()) {
    throw Error('Choose a repository, base branch and model')
  }
  if (!Array.isArray(checks) || !checks.length ||
      checks.some(cmd => !Array.isArray(cmd) || !cmd.length || cmd.some(x => typeof x !== 'string'))) {
    throw Error('Provide at least one check as an argument array')
  }
  if (!Array.isArray(queues) || !queues.length) throw Error('Select queues')
  const opencodeOptions = {}
  for (const key of ['opencodeExecutable','opencodeConfig','opencodeData']) {
    const value = config[key]?.trim()
    if (!value) continue
    if (!path.isAbsolute(value)) throw Error('Expected an absolute path for ' + key)
    opencodeOptions[key] = value
  }
  const workDirectory = config.workDirectory?.trim() || defaultWorkDirectory
  if (!path.isAbsolute(workDirectory)) throw Error('Expected an absolute path for workDirectory')
  const id = randomUUID()
  return {
    id, repo, base, model, checks, ...opencodeOptions, workDirectory, push: push === true, chain: chain === true,
    plan: config.plan === true, setup: config.setup ?? [],
    queues: queues.map(({name, tasks}, i) => {
      const run = createRun(tasks)
      if (!name?.trim() || tasks.some(t => !t.prompt?.trim())) throw Error('Missing name or prompt')
      return {
        name, branch: 'queue/' + id + '-' + (i + 1),
        tasks: run.map((t, j) => ({...t, prompt: tasks[j].prompt, calls: [], results: []})),
      }
    }),
  }
}
