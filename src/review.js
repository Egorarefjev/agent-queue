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

// Budget conservatively for code, tool reads, instructions and the reply.
// Unknown model windows keep the previous prompt size, but never block review.
export function reviewParts(diff, contextLimit) {
  const size=Number.isSafeInteger(contextLimit)&&contextLimit>0 ? Math.max(256,Math.floor(contextLimit/2)) : 60000
  const parts=[]
  for(let start=0;start<diff.length;) {
    let end=Math.min(start+size,diff.length)
    if(end<diff.length) {
      // Prefer whole files, then whole lines. Even a single oversized line
      // is reviewed in full across parts.
      const file=diff.lastIndexOf('\ndiff --git ',end-1)+1
      const line=diff.lastIndexOf('\n',end-1)+1
      if(file>start)end=file
      else if(line-start>=size/2)end=line
      else if(/[\uD800-\uDBFF]/.test(diff[end-1]))end--
    }
    const header=diff.lastIndexOf('\ndiff --git ',start-1)+1
    parts.push({text:diff.slice(start,end),continuation:start>header?diff.slice(header,diff.indexOf('\n',header)).slice(0,2000):''})
    start=end
  }
  return parts
}
