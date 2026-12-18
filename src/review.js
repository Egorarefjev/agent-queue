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
