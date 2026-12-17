import test from 'node:test'
import assert from 'node:assert/strict'
import { countCompactions, inspectCompactions } from '../src/compactions.js'

const session='ses_test'
test('v1 counts only completed summaries, v2 counts completed compactions, and deduplicates',()=>{
  const summary={role:'assistant',id:'a',summary:true,mode:'compaction',time:{completed:1},finish:'stop'}
  assert.equal(countCompactions({info:{id:session},messages:[{info:summary},{info:summary},{info:{...summary,id:'b',finish:undefined}},{info:{...summary,id:'c',error:{name:'oops'}}}]},session),1)
  assert.equal(countCompactions({info:{id:session},messages:[{type:'compaction',id:'a',status:'completed'},{type:'compaction',id:'b',status:'failed'},{type:'compaction',id:'c',status:'running'}]},session),1)
  assert.equal(countCompactions({info:{id:session},messages:[{type:'assistant',id:'a'}]},session),0)
  assert.equal(countCompactions({info:{id:'ses_other'},messages:[{type:'assistant'}]},session),undefined)
  assert.equal(countCompactions({info:{id:session},messages:[{type:'unknown'}]},session),undefined)
})

test('reads only a bounded export, falls back to v1 syntax and returns count without transcript',async()=>{
  const script=`
    if(process.argv[1]!=='export') process.exit(1)
    console.error('Loading session')
    console.log(JSON.stringify({info:{id:'ses_test'},messages:[{type:'compaction',id:'a',status:'completed',summary:'private transcript'}]}))
  `
  const result=await inspectCompactions({work:process.cwd(),session,command:[process.execPath,'-e',script,'--'],env:{},invocation:args=>({args})})
  assert.equal(result.count,1)
  assert.deepEqual(Object.keys(result).sort(),['at','count'])
})
