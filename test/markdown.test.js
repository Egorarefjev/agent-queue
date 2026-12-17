import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseMarkdownTask, readMarkdownTasks } from '../src/markdown.js'
import { prepare } from '../src/store.js'

test('imports old task files, retains dependencies and Markdown, sorts filenames numerically',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'queue-md-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const a = join(dir,'2-start.md'), b = join(dir,'10-finish.md')
  await writeFile(a,'# Начало\n\nТекст')
  await writeFile(b,'\uFEFFdepends: 2-start\r\n# Finish\r\n\r\n**Check**\r\n')
  const tasks = await readMarkdownTasks([b,a])
  assert.deepEqual(tasks,[
    {id:'2-start',after:'',prompt:'# Начало\n\nТекст'},
    {id:'10-finish',after:'2-start',prompt:'# Finish\n\n**Check**'},
  ])
  const run = prepare({repo:dir,base:'dev',model:'test',checks:[['npm','test']],
    queues:[{name:'Imported',tasks:tasks.map(({after,...task})=>({...task,needs:after ? after.split(', ') : []}))}]})
  assert.deepEqual(run.queues[0].tasks[1].needs,['2-start'])
  await assert.rejects(readMarkdownTasks([a,a]),/Duplicate/)
})

test('rejects empty or non-Markdown files',()=>{
  assert.throws(()=>parseMarkdownTask('task.md','depends: earlier\n '),/empty/)
  assert.throws(()=>parseMarkdownTask('task.txt','prompt'),/Markdown/)
})
