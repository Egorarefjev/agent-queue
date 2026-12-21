// Convert the previous queue's known fields. Never import arbitrary environment variables or tasks.
export function importLegacyConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Ожидается объект конфигурации JSON')
  const result = {}
  for (const [key, raw] of Object.entries({
    repo:value.repo, base:value.base, model:value.model, workDirectory:value.workDirectory,
    opencodeExecutable:value.opencodeExecutable ?? value.cli,
    opencodeConfig:value.opencodeConfig ?? value.env?.OPENCODE_CONFIG,
    opencodeData:value.opencodeData ?? value.env?.XDG_DATA_HOME,
  })) {
    if (typeof raw === 'string') result[key] = raw
  }
  for (const key of ['preflight','setup','format','checks']) {
    if (value[key] === undefined) continue
    if (typeof value[key] === 'string') result[key] = value[key]
    else if (Array.isArray(value[key]) && value[key].every(cmd=>Array.isArray(cmd) && cmd.length && cmd.every(x=>typeof x==='string'))) {
      result[key] = value[key].map(cmd=>JSON.stringify(cmd)).join('\n')
    } else throw Error('Некорректные команды: ' + key)
  }
  if (typeof value.eslintFix === 'boolean') result.eslintFix=value.eslintFix
  for (const key of ['maxFixAttempts','contextLimit','fixContextThreshold','idleTimeout','agentTimeout','commandTimeout']) {
    if (Number.isSafeInteger(value[key]) || typeof value[key]==='string') result[key]=String(value[key])
  }
  for (const key of ['instructions','planPrompt','buildPrompt','fixPrompt','reviewPrompt']) {
    if(typeof value[key]==='string') result[key]=value[key]
  }
  if (typeof value.plan === 'boolean') result.plan = value.plan
  if (typeof value.chain === 'boolean') result.chain = value.chain
  // Push is a separate explicit decision in the new UI.
  if (!Object.keys(result).length) throw Error('В JSON не найдены настройки очереди')
  return result
}
