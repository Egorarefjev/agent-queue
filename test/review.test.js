import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReview, reviewParts } from '../src/review.js'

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
  const parts=reviewParts(multi,262144)
  assert.equal(parts.map(p=>p.text).join(''),multi)
  assert.ok(parts.every(p=>p.text.length<=131072))
  assert.ok(parts[1].text.startsWith('diff --git a/b'))
  assert.match(parts.at(-1).continuation,/diff --git a\/b/)
})
