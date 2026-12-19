import test from 'node:test'
import assert from 'node:assert/strict'
import { commitSubject, queueBranch } from '../src/git-names.js'
import { git } from '../src/git.js'

const task={id:'0304-endpoint',prompt:'# 0304 — Открыть разрешение образа владельцу\nПодробности'}
test('commit subject uses just the readable heading and filters credentials',()=>{
  assert.equal(commitSubject(task),'Открыть разрешение образа владельцу')
  assert.equal(commitSubject({...task,prompt:'token=private'}),'endpoint')
  assert.ok([...commitSubject({...task,prompt:'Длинная задача '.repeat(20)})].length<=80)
})
test('branch names use the queue or task and stay valid and distinct',()=>{
  const branch=(name,i=0)=>queueBranch(name,task,'abcdef12-1234',i)
  assert.match(branch('Версии задач'),/^queue\/versii-zadach-[a-f0-9]{8}$/)
  assert.match(branch('Очередь 2'),/^queue\/otkryt-/)
  assert.notEqual(branch('API'),branch('API',1))
  for(const name of ['...@{~/.lock','🔒','API / jobs','Очередь 1'])git(process.cwd(),'check-ref-format','--branch',branch(name))
})
