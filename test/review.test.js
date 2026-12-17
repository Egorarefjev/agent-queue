import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReview } from '../src/review.js'

test('only an unambiguous standalone final verdict is accepted',()=>{
  assert.deepEqual(parseReview('APPROVE'),{verdict:'APPROVE',notes:''})
  assert.deepEqual(parseReview('Non-blocking note.\r\nAPPROVE\r\n'),{verdict:'APPROVE',notes:'Non-blocking note.'})
  assert.deepEqual(parseReview('Fix authorization.\nCHANGES_REQUIRED'),{verdict:'CHANGES_REQUIRED',notes:'Fix authorization.'})
  for(const text of ['Do not APPROVE','APPROVE\nMore text','CHANGES_REQUIRED','CHANGES_REQUIRED\nAPPROVE','APPROVE\nAPPROVE','No verdict','APPROVE or CHANGES_REQUIRED']) {
    assert.equal(parseReview(text).verdict,'INVALID',text)
  }
})
