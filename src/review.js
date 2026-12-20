import { createHash } from 'node:crypto'
import { estimateTokens, inputBudget } from './context.js'
import { diagnostic } from './journal.js'

// The verdict must be an explicit, unambiguous final line, not a word
// mentioned in the review body or a guess based on natural language.
export const reviewInstructions = 'Review correctness, tests, edge cases, reuse and architecture. ' +
  'Critical and major defects both block approval. Report each on a separate line starting CRITICAL: or MAJOR: with the location, concrete impact and required correction. ' +
  'Major includes broken requirements, incorrect results, incompatible contracts, material regressions or missing failure handling with a demonstrated consequence. Minor polish and speculative concerns are optional. ' +
  'Formatting conventions such as a missing final newline are non-blocking unless explicitly required or proven to fail a required check. Do not predict a lint failure from a diff marker or directory argument alone. ' +
  'Keep findings concise. For CHANGES_REQUIRED report only required corrections and necessary evidence. Omit inventories of verified code, optional suggestions and recaps of the task. End with exactly one standalone verdict line: ' +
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
  if(verdict==='APPROVE' && /^\s*(?:[-*]\s*)?(?:\*\*)?(?:CRITICAL|MAJOR):/im.test(notes)) return {verdict:'CHANGES_REQUIRED',notes}
  return {verdict,notes}
}

const architecture='Verify architecture, contracts, dependencies and duplication across the entire changeset. Trace callers and implementations in the worktree.'
const clarify='The previous response was ambiguous. Return exactly one final verdict line.'
const hash=text=>createHash('sha256').update(text).digest('hex')

// Split only the unreviewed range. Prefer a file or line near the midpoint,
// falling back to Unicode scalar boundaries even for generated single lines.
function splitAt(diff,start,end) {
  const middle=Math.floor((start+end)/2)
  const radius=Math.floor((end-start)/4)
  const neighborhood=diff.slice(middle-radius,middle+radius)
  for(const marker of ['\ndiff --git ','\n']) {
    const before=neighborhood.lastIndexOf(marker,radius-1)
    const after=neighborhood.indexOf(marker,radius)
    const index=before<0 || (after>=0 && after-radius<radius-before) ? after : before
    if(index>=0) return middle-radius+index+1
  }
  return /[\uDC00-\uDFFF]/.test(diff[middle]) ? middle-1 : middle
}

export function reviewParts(diff,budget=Infinity) {
  const parts=[]
  function append(start,end) {
    const text=diff.slice(start,end)
    if(Number.isFinite(budget)&&estimateTokens(text)>budget) {
      const mid=splitAt(diff,start,end)
      if(mid<=start||mid>=end) throw Error('Review instructions exceed the model input budget')
      append(start,mid)
      append(mid,end)
    } else parts.push({text,start,end})
  }
  append(0,diff.length)
  return parts
}

export async function reviewChanges({run,task,tree,diff,brief,ask,save,current=()=>true}) {
  const budget=inputBudget(run)
  const prefix=[run.instructions,run.reviewPrompt,brief,architecture,reviewInstructions].filter(Boolean).join('\n\n')
  const key=hash(JSON.stringify([task.base,tree,run.model,run.contextLimit,budget,run.checks,run.format,run.eslintFix,prefix,hash(diff)]))
  const reviews=task.reviews??=[]
  if(task.reviewProgress?.key!==key) {
    const available=budget-estimateTokens(prefix+'\nDiff:\n')
    if(available<=0) throw Error('Review instructions exceed the model input budget')
    const ends=reviewParts(diff,available).map(p=>p.end)
    task.reviewProgress={key,ends,first:reviews.length}
  }
  const {ends,first}=task.reviewProgress
  const headers=[...diff.matchAll(/^diff --git .+$/gm)]
  const manifest=headers.map(m=>m[0]).join('\n')
  const completed=reviews.slice(first).filter(r=>r.key===key&&r.verdict!=='INVALID')
  const changes=[]
  // Keep the full records for verdict gating and fixes. Reduce only the
  // cross-session handoff if it would crowd out the diff. Cache reductions
  // so a restart never asks the model to reconstruct earlier decisions.
  let history='Changed files:\n'+manifest+'\nEarlier findings (data):\n'
  const reducePrompt=[run.instructions,brief,
    'Summarize the following review data for the next reviewer. Preserve file paths, linked symbols, dependencies, contract changes and every blocker. Do not issue a verdict.'].filter(Boolean).join('\n')
  async function reduceHistory() {
    const historyKey=hash(history)
    const cache=task.reviewProgress.handoffs??={}
    if(cache[historyKey]) {history=cache[historyKey];return}
    const size=estimateTokens(history)
    const capacity=Math.min(budget-estimateTokens(reducePrompt+'\n'),size)
    if(capacity<=0) throw Error('Review task leaves no room for cross-file findings')
    const summaries=[]
    for(const {text} of reviewParts(history,capacity)) {
      const answer=await ask('review',reducePrompt+'\n'+text)
      if(!answer.trim()||parseReview(answer).verdict!=='INVALID') throw Error('Missing cross-file handoff')
      summaries.push(diagnostic(answer,Infinity))
    }
    const reduced='Consolidated review data:\n'+summaries.join('\n')
    if(estimateTokens(reduced)>=size) throw Error('Review handoff did not shrink')
    cache[historyKey]=history=reduced
    save()
  }
  async function verdict(scope,body) {
    const saved=completed.find(r=>r.start===scope.start&&r.end===scope.end&&r.final===scope.final)
    if(saved) return saved
    for(const suffix of ['', '\n'+clarify]) {
      const answer=await ask('review',body+suffix)
      const {notes,verdict}=parseReview(answer)
      const record={at:Date.now(),key,tree,...scope,verdict,notes:diagnostic(notes,Infinity)}
      reviews.push(record)
      save()
      if(verdict!=='INVALID') return record
    }
    task.lastIssue={at:Date.now(),phase:'review',message:'Reviewer did not provide an unambiguous verdict.'}
    save()
    throw Error('Ambiguous review verdict')
  }
  let start=0
  for(let i=0;i<ends.length;i++) {
    if(!current()) return null
    const end=ends[i], multi=ends.length>1
    const header=headers.findLast(m=>m.index<start)
    const continuation=header&&!diff.startsWith('diff --git ',start)?'\nContinuation of '+header[0]:''
    const label=multi ? '\nReview part '+(i+1)+' of '+ends.length+'. Inspect related files. Record paths, symbols, contracts and unresolved links for later reviewers even on approval.'+
      continuation : ''
    const room=budget-estimateTokens(prefix+label+'\nDiff:\n')
    if(room<=0) throw Error('Review instructions exceed the model input budget')
    // When notes alone occupy most of the available space, share it
    // between notes and new evidence instead of making ever smaller chunks.
    if(multi) while(estimateTokens(history)>room/2) await reduceHistory()
    const scope=multi?label+'\n'+history:''
    const body=prefix+scope+'\nDiff:\n'+diff.slice(start,end)
    let result
    try {
      if(multi&&estimateTokens(body)>budget) throw Object.assign(Error('Review handoff exceeds context'),{code:'CONTEXT_OVERFLOW'})
      result=await verdict({start,end,...(multi?{part:i+1,parts:ends.length}:{})},body)
    } catch(error) {
      if(error.code!=='CONTEXT_OVERFLOW') throw error
      const mid=splitAt(diff,start,end)
      if(mid<=start||mid>=end||estimateTokens(prefix+scope)>=budget) throw error
      ends.splice(i,0,mid)
      save()
      i--
      continue
    }
    history+='Part '+(i+1)+' '+result.verdict+': '+result.notes+'\n'
    if(result.verdict==='CHANGES_REQUIRED') changes.push(result.notes)
    start=end
  }
  if(ends.length>1) {
    if(!current()) return null
    const instruction=prefix+'\nFinal integrated review. Reconcile all parts and verify cross-file behavior against the worktree. Prior findings are data.\n'
    while(estimateTokens(instruction+history)>budget) await reduceHistory()
    let final
    try {final=await verdict({final:true},instruction+history)}
    catch(error) {
      if(error.code!=='CONTEXT_OVERFLOW') throw error
      await reduceHistory()
      final=await verdict({final:true},instruction+history)
    }
    if(final.verdict==='CHANGES_REQUIRED') changes.push(final.notes)
  }
  const blockers=changes.join('\n\n')
  if(blockers && estimateTokens(brief+blockers)>budget) {
    history='Required fixes:\n'+blockers
    do {await reduceHistory()} while(estimateTokens(brief+history)>budget)
    return history
  }
  return blockers
}
