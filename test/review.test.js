import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReview, reviewParts, reviewChanges } from '../src/review.js'

test('only an unambiguous standalone final verdict is accepted',()=>{
  assert.deepEqual(parseReview('APPROVE'),{verdict:'APPROVE',notes:''})
  assert.deepEqual(parseReview('Non-blocking note.\r\nAPPROVE\r\n'),{verdict:'APPROVE',notes:'Non-blocking note.'})
  assert.deepEqual(parseReview('Fix authorization.\nCHANGES_REQUIRED'),{verdict:'CHANGES_REQUIRED',notes:'Fix authorization.'})
  for(const text of ['Do not APPROVE','APPROVE\nMore text','CHANGES_REQUIRED','CHANGES_REQUIRED\nAPPROVE','APPROVE\nAPPROVE','No verdict','APPROVE or CHANGES_REQUIRED']) {
    assert.equal(parseReview(text).verdict,'INVALID',text)
  }
})

test('review partition respects known context and preserves every character',()=>{
  const header='diff --git a/a b/a\n'
  const diff=header+'+'+'x'.repeat(70000)+'\n'
  assert.equal(reviewParts(diff,262144).length,1)
  assert.equal(reviewParts(diff).map(p=>p.text).join(''),diff)
  const multi=diff+'diff --git a/b b/b\n+'+'y'.repeat(140000)
  assert.equal(reviewParts(multi,262144).length,1)
  const parts=reviewParts(multi,32768)
  assert.equal(parts.map(p=>p.text).join(''),multi)
  assert.ok(parts.length>1)
  assert.ok(parts[1].text.startsWith('diff --git a/b'))
})

test('multipart resumes from durable findings and final review can block the whole tree',async()=>{
  const task={base:'base'}
  const diff=['api','ui'].map(name=>'diff --git a/'+name+' b/'+name+'\n+'+'x'.repeat(6500)+'\n').join('')
  const args={task,tree:'tree',diff,run:{model:'small',contextLimit:4096},brief:'Original job and plan',save(){}}
  await assert.rejects(reviewChanges({...args,ask:async(_,prompt)=>{
    assert.match(prompt,/Original job and plan/)
    assert.match(prompt,/diff --git a\/ui/)
    if(prompt.includes('part 1 of')) return 'api returns itemId\nAPPROVE'
    throw Error('crash')
  }}),/crash/)
  const restored=JSON.parse(JSON.stringify(task))
  const prompts=[]
  const result=await reviewChanges({...args,task:restored,ask:async(_,prompt)=>{
    prompts.push(prompt)
    assert.match(prompt,/api returns itemId/)
    if(prompt.includes('Final integrated')) {
      assert.match(prompt,/architecture, contracts, dependencies and duplication/)
      assert.match(prompt,/ui reads id/)
      return 'Fix mismatch\nCHANGES_REQUIRED'
    }
    return 'ui reads id\nAPPROVE'
  }})
  assert.equal(result,'Fix mismatch')
  assert.equal(prompts.length,2)
  assert.equal(restored.reviews.length,3)
  assert.equal(restored.reviews.at(-1).final,true)
  const changed=await reviewChanges({...args,task:restored,run:{model:'big',contextLimit:262144},ask:async(_,prompt)=>{
    assert.ok(prompt.endsWith(diff))
    return 'APPROVE'
  }})
  assert.equal(changed,'')
  assert.equal(restored.reviews.length,4)
})

test('provider overflow splits only rejected ranges and final approval cannot erase blockers',async()=>{
  const task={}
  const diff='diff --git a/lib b/lib\n+'+'😀'.repeat(6000)
  const parts=[]
  const result=await reviewChanges({run:{model:'unknown'},task,tree:'a',diff,brief:'test',save(){},ask:async(_,prompt)=>{
    if(prompt.includes('Final integrated'))return 'APPROVE'
    const text=prompt.split('\nDiff:\n')[1]
    if(text.length>7000) throw Object.assign(Error('too long'),{code:'CONTEXT_OVERFLOW'})
    assert.ok(text.isWellFormed())
    parts.push(text)
    return parts.length===1?'Repair caller\nCHANGES_REQUIRED':'APPROVE'
  }})
  assert.equal(parts.join(''),diff)
  assert.equal(result,'Repair caller')
})

test('review stores all notes beyond historical size and count limits',async()=>{
  const task={}
  const notes='First contract\n'+'z'.repeat(17000)+'\nLast contract'
  const args={run:{contextLimit:262144},task,brief:'task',save(){},ask:async()=>notes+'\nCHANGES_REQUIRED'}
  for(let i=0;i<22;i++) {
    assert.equal(await reviewChanges({...args,tree:String(i),diff:'change '+i}),notes)
  }
  assert.equal(task.reviews.length,22)
  assert.equal(task.reviews[0].notes,notes)
})

test('long inter-part notes are consolidated without losing the original blocking evidence',async()=>{
  const task={}
  const notes='Unresolved caller '+ 'z'.repeat(7500)
  const diff='diff --git a/file b/file\n+'+'x'.repeat(13000)
  const result=await reviewChanges({run:{contextLimit:4096},task,tree:'a',diff,brief:'task',save(){},ask:async(_,prompt)=>{
    if(prompt.includes('Summarize the following'))return 'Preserve caller link'
    if(prompt.includes('part 1 of')) return notes+'\nCHANGES_REQUIRED'
    assert.match(prompt,/Preserve caller link/)
    return 'APPROVE'
  }})
  assert.equal(result,notes)
  assert.equal(task.reviews[0].notes,notes)
})

test('explicit major and critical findings override a contradictory approval',()=>{
  for(const severity of ['MAJOR','CRITICAL']) {
    assert.equal(parseReview(severity+': lost version on concurrent update\nAPPROVE').verdict,'CHANGES_REQUIRED')
  }
  assert.equal(parseReview('Minor: optional rename\nAPPROVE').verdict,'APPROVE')
})
