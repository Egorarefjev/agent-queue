// Phase timing is observation only. It never changes scheduler decisions.
export function finishPhase(task, at = Date.now()) {
  const phase = task.timeline?.at(-1)
  if (phase && phase.finished === undefined) phase.finished = Math.max(phase.started,at)
}

export function startPhase(task, name, at = Date.now()) {
  const phase = task.timeline?.at(-1)
  if (phase?.name === name && phase.finished === undefined) return
  finishPhase(task,at)
  task.phase = name
  ;(task.timeline ??= []).push({name,started:at})
}

// A crashed process cannot report the actual stop time. Close its last phase at
// the last known event, rather than charging the entire time until recovery.
export function recoverPhase(task) {
  const phase = task.timeline?.at(-1)
  if (!phase || phase.finished !== undefined) return
  const last = Math.max(phase.started,
    ...task.calls.map(c=>Math.max(c.started ?? 0,c.lastOutputAt ?? 0,c.lastEvent?.at ?? 0,c.finished ?? 0)),
    ...task.results.map(r=>r.finished ?? 0))
  finishPhase(task,last)
}

export function recordStep(call, part, at = Date.now()) {
  const tokens = {...part.tokens}
  // V2 reports these five disjoint token counts, but no total. Only derive
  // it when all components are present; V1's reported total remains authoritative.
  const components=[tokens.input,tokens.output,tokens.reasoning,tokens.cache?.read,tokens.cache?.write]
  if(tokens.total===undefined && components.every(n=>Number.isSafeInteger(n)&&n>=0)) {
    tokens.total=components.reduce((sum,n)=>sum+n,0)
  }
  const sample = {at,step:call.steps}
  if(Number.isFinite(call.stepStartedAt)) {
    sample.ms=Math.max(0,at-call.stepStartedAt)
    delete call.stepStartedAt
  }
  for (const [k,v] of Object.entries({...tokens, cacheRead:tokens.cache?.read, cacheWrite:tokens.cache?.write})) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      call.tokens[k] = (call.tokens[k] || 0) + v
      sample[k] = v
    }
  }
  ;(call.samples ??= []).push(sample)
}

// A completed edit tool is observable even when the resulting diff is empty.
export function recordEditProgress(call, part, at) {
  if (!['build','fix'].includes(call.role)) return
  const {tool,state}=part
  if (state?.status!=='completed' || state.error) return
  if (['edit','write','apply_patch','multiedit'].includes(tool)) {
    call.lastEditMs=Math.max(0,at-call.started)
    call.firstEditMs??=call.lastEditMs
    call.lookupsAfterEdit=0
  } else if (['read','grep','glob','list','qdocs_lookup'].includes(tool) || tool?.startsWith?.('serena_')) {
    const key=call.firstEditMs===undefined?'lookupsBeforeEdit':'lookupsAfterEdit'
    call[key]=(call[key]??0)+1
  }
}
