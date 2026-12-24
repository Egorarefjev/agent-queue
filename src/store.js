import { queueBranch } from './git-names.js'
import fs from 'node:fs'
import { localPort } from './polystrata.js'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { validateFormat } from './format.js'
import { configuredContext } from './context.js'
import { createRun } from './scheduler.js'

export function save(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600, flush: true })
  fs.renameSync(tmp, file)
}

export const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))

export const defaultReportDirectory = path.resolve(import.meta.dirname,'../reports')

export const defaultWorkDirectory = path.resolve(import.meta.dirname,'../worktrees')

function validCommands(commands) {
  return Array.isArray(commands) && commands.every(cmd=>Array.isArray(cmd) && cmd.length &&
    cmd.every(arg=>typeof arg==='string' && !arg.includes('\0')) && cmd[0].trim())
}

export function prepareSettings(config) {
  const { repo, base, model, checks, push = false } = config
  if (!path.isAbsolute(repo) || !base || base.startsWith('-') || !model?.trim()) {
    throw Error('Choose a repository, base branch and model')
  }
  if (!validCommands(checks) || !checks.length) {
    throw Error('Provide at least one check as an argument array')
  }
  const prompts = {}
  for(const key of ['instructions','planPrompt','buildPrompt','fixPrompt','reviewPrompt']) {
    if(config[key]==null) continue
    if(typeof config[key]!=='string') throw Error('Invalid prompt: '+key)
    if(config[key].trim()) prompts[key]=config[key].trim()
  }
  const opencodeOptions = {}
  for (const key of ['opencodeExecutable','opencodeConfig','opencodeData']) {
    const value = config[key]?.trim()
    if (!value) continue
    if (!path.isAbsolute(value)) throw Error('Expected an absolute path for ' + key)
    opencodeOptions[key] = value
  }
  const workDirectory = config.workDirectory?.trim() || defaultWorkDirectory
  if (!path.isAbsolute(workDirectory)) throw Error('Expected an absolute path for workDirectory')
  const explicitContext = config.contextLimit == null || config.contextLimit === '' ? undefined : Number(config.contextLimit)
  if (explicitContext !== undefined && (!Number.isSafeInteger(explicitContext) || explicitContext <= 0)) throw Error('Invalid context limit')
  const fixContextThreshold = config.fixContextThreshold === undefined || config.fixContextThreshold === '' ? 70 : Number(config.fixContextThreshold)
  if (!Number.isInteger(fixContextThreshold) || fixContextThreshold < 0 || fixContextThreshold > 100) throw Error('Invalid fix context threshold')
  const contextLimit = explicitContext ?? configuredContext(opencodeOptions.opencodeConfig,model)
  const maxFixAttempts = config.maxFixAttempts === undefined || config.maxFixAttempts === '' ? 3 : Number(config.maxFixAttempts)
  if (!Number.isSafeInteger(maxFixAttempts) || maxFixAttempts < 1) throw Error('Invalid fix budget')
  const preflight = config.preflight ?? []
  if (!validCommands(preflight)) throw Error('Invalid preflight commands')
  const timeouts = {}
  for (const [key, fallback, min] of [['idleTimeout',900000,1],['commandTimeout',0,0],['agentTimeout',0,0]]) {
    const value = config[key] === undefined || config[key] === '' ? fallback : Number(config[key])
    if (!Number.isSafeInteger(value) || value < min || value > 2147483647) throw Error('Invalid timeout: ' + key)
    timeouts[key] = value
  }
  const setup = config.setup ?? []
  if (!validCommands(setup)) throw Error('Invalid setup commands')
  return {
    repo, base, model, checks, polystrataPort:localPort(config.polystrataPort), ...prompts, ...opencodeOptions, workDirectory, push: push === true, ...timeouts,
    contextLimit, fixContextThreshold, maxFixAttempts, preflight, eslintFix:config.eslintFix===true, format:validateFormat(config.format),
    plan: config.plan === true, setup,
    // Preserve whether the limit was explicitly selected or inferred from the model.
    explicitContext:explicitContext??null,
  }
}

export function prepare(config) {
  const { queues, chain } = config
  if (!Array.isArray(queues) || !queues.length) throw Error('Select queues')
  const id = randomUUID()
  const reportDirectory = config.reportDirectory?.trim() || defaultReportDirectory
  if (!path.isAbsolute(reportDirectory)) throw Error('Expected an absolute path for reportDirectory')
  const defaults = queues.some(q=>!q.settings) ? prepareSettings(config) : {}
  return structuredClone({
    id, createdAt:Date.now(), reportDirectory, ...defaults, chain: chain === true,
    queues: queues.map(({name, tasks, profile, settings, draftId}, i) => {
      const run = createRun(tasks)
      if (!name?.trim() || tasks.some(t => !t.prompt?.trim())) throw Error('Missing name or prompt')
      return {
        ...(draftId ? {draftId} : {}), name, ...(settings ? {profile, settings:prepareSettings(settings)} : {}), branch: queueBranch(name,tasks[0],id,i),
        tasks: run.map((t, j) => ({...t, prompt: tasks[j].prompt, calls: [], results: []})),
      }
    }),
  })
}
