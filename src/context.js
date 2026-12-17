import fs from 'node:fs'

const positive = n => Number.isSafeInteger(n) && n > 0

// The selected model's config is only a fallback. The user can override it
// when the actual local inference server was started with a different window.
export function configuredContext(configPath, model) {
  if (!configPath) return undefined
  try {
    const config = JSON.parse(fs.readFileSync(configPath,'utf8').replace(/^\uFEFF/,''))
    const slash = model.indexOf('/')
    if (slash < 1) return undefined
    const provider = model.slice(0,slash), id = model.slice(slash+1)
    const limit = (config.provider ?? config.providers)?.[provider]?.models?.[id]?.limit
    const limits = [limit?.context,limit?.input].filter(positive)
    return limits.length ? Math.min(...limits) : undefined
  } catch {
    // JSONC, missing files and unknown models are not reliable measurements.
    return undefined
  }
}

export function contextUsage(call, limit) {
  if (!positive(limit) || call?.stepOpen || !call?.success) return undefined
  const total = call.samples?.at(-1)?.total
  // Only a completed individual step, never the summed call counters.
  // An impossible value may be cumulative provider accounting.
  if (!positive(total) || total > limit) return undefined
  return {used:total,limit,percent:total/limit*100}
}

export function fixDecision(run, task) {
  if (!task.session) return {fresh:true,reason:'no_session'}
  const threshold = run.fixContextThreshold ?? 70
  if (threshold === 0) return {fresh:false,reason:'disabled'}
  const previous = task.calls?.findLast(c=>c.session===task.session && ['build','fix'].includes(c.role))
  const usage = contextUsage(previous,run.contextLimit)
  if (!usage) return {fresh:false,reason:'unknown'}
  const fresh = usage.percent >= threshold
  return {fresh,reason:fresh?'threshold':'below_threshold',threshold,...usage}
}
