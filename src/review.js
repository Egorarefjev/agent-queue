// The verdict must be an explicit, unambiguous final line, not a word
// mentioned in the review body or a guess based on natural language.
export const reviewInstructions = 'Review correctness, tests, edge cases, reuse and architecture. ' +
  'Give concise findings and optional non-blocking observations first. End with exactly one standalone verdict line: ' +
  'APPROVE if there are no blocking issues, or CHANGES_REQUIRED if there are blocking issues. ' +
  'For CHANGES_REQUIRED, describe the concrete required fixes before the verdict. Non-blocking observations must not require changes.'

export function parseReview(answer) {
  const lines=answer.trim().split(/\r?\n/)
  const markers=lines.map(line=>line.trim()).filter(line=>['APPROVE','CHANGES_REQUIRED'].includes(line))
  const verdict=lines.at(-1)?.trim()
  const notes=lines.slice(0,-1).join('\n').trim()
  if(markers.length!==1||markers[0]!==verdict||(verdict==='CHANGES_REQUIRED'&&!notes)) {
    return {verdict:'INVALID',notes:answer.trim()}
  }
  return {verdict,notes}
}

// A reviewer session belongs to one task and one active workflow. Resume only
// after a confirmed rejection, on small changes to previously reviewed paths.
export function followupReview(work, base, tree, previous, model, git) {
  if (!previous?.session || previous.model !== model || previous.tree===tree) return
  const paths = (from,to)=>git(work,'diff','--no-renames','--name-only','-z',from,to).split('\0').filter(Boolean)
  const original = new Set(paths(base,previous.tree))
  const changed = paths(previous.tree,tree)
  if (changed.length>6 || changed.some(p=>!original.has(p) || /migration|schema|package\.json/i.test(p))) return
  const delta = git(work,'diff','--no-ext-diff',previous.tree,tree)
  if (!delta || delta.length>12000) return
  return {session:previous.session,prompt:'Recheck your previous blocking findings and the complete resulting change, including interactions. Read current files as needed.\n'+reviewInstructions+'\nChanges since your last review:\n'+delta}
}
