import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {roleConfig} from '../src/opencode-role.js'
import {git,publish,snapshot} from '../src/git.js'
import {reviewTask} from '../src/recheck.js'

function fixture(t) {
  const root=fs.mkdtempSync(join(tmpdir(),'queue files '))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const work=join(root,'task')
  fs.mkdirSync(work)
  function call(role,...requests) {
    const [node,...args]=roleConfig(work,role,true,'2.6.6').mcp.qfiles.command
    const input=requests.map(([name,path,destination],id)=>JSON.stringify({jsonrpc:'2.0',id,
      method:'tools/call',params:{name,arguments:{path,destination}}})).join('\n')+'\n'
    return execFileSync(node,args,{input,encoding:'utf8'}).trim().split('\n').map(line=>JSON.parse(line).result)
  }
  return {root,work,call}
}

test('file mutation tools are available only in build and fix',()=>{
  for(const v2 of [true,false]) for(const role of ['build','fix','plan','review']) {
    const {mcp,permission,write}=roleConfig(process.cwd(),role,v2,'2.6.6')
    assert.equal(!!mcp.qfiles,write)
    for(const name of ['qfiles_delete','qfiles_move']) assert.equal(permission[name]==='allow',write)
    assert.equal(permission.read['.git'],'deny')
    assert.equal(permission.bash,'deny')
  }
})

test('binary moves preserve bytes and deletions survive re-review and publish',async t=>{
  const {work,call}=fixture(t)
  git(work,'init','-b','dev')
  git(work,'config','user.name','Test')
  git(work,'config','user.email','test@example.org')
  const bytes=Buffer.from([82,73,70,70,0,255,128,0,87,69,66,80])
  fs.writeFileSync(join(work,'old.txt'),'old\n')
  fs.writeFileSync(join(work,'old.webp'),bytes)
  git(work,'add','-A')
  git(work,'commit','-m','base')
  const base=git(work,'rev-parse','HEAD')
  git(work,'branch','queue/test')
  const task={base,work,id:'asset',prompt:'Clean assets'}
  const run={repo:work,model:'mock',contextLimit:262144}
  assert.ok(!call('build',['move','old.webp','assets/new.webp'])[0].isError)
  assert.deepEqual(fs.readFileSync(join(work,'assets/new.webp')),bytes)
  for(const name of ['a.webp','b.webp']) fs.writeFileSync(join(work,name),bytes)
  async function review(tree,answer) {
    const diff=git(work,'diff',base,tree)
    await reviewTask({run,task,tree,diff,brief:task.prompt,current:()=>true,save(){},ask:async(role,prompt,session,mode)=>{
      assert.equal(mode.focused,false)
      assert.ok(prompt.includes(diff))
      return answer
    }})
    return diff
  }
  await review(snapshot(work,base),'MAJOR: Remove a.webp and b.webp per task\nCHANGES_REQUIRED')
  const results=call('fix',...['a.webp','b.webp','old.txt','assets/new.webp'].map(p=>['delete',p]))
  assert.ok(results.every(r=>!r.isError))
  const tree=snapshot(work,base)
  const diff=await review(tree,'APPROVE')
  assert.match(diff,/deleted file mode/)
  assert.match(diff,/Binary files a\/old.webp and \/dev\/null differ/)
  assert.doesNotMatch(diff,/a\.webp|b\.webp/)
  publish(run,{tip:base,branch:'queue/test'},task,tree,()=>{})
  assert.equal(git(work,'ls-tree','-r','queue/test'),'')
})

test('both endpoints reject escape, Git, links, credentials and overwrite',t=>{
  const {root,work,call}=fixture(t)
  fs.writeFileSync(join(root,'outside'),'safe')
  fs.symlinkSync(root,join(work,'link'),'junction')
  for(const file of ['keep','other','.git','.env']) fs.writeFileSync(join(work,file),file)
  const paths=['../outside',join(root,'outside'),'link/outside','link','.git','.GIT/config','sub\\.git\\HEAD','.env','keep:stream','C:\\other']
  const requests=paths.flatMap(p=>[['delete',p],['move','keep',p],['move',p,'new']])
  requests.push(['move','keep','other'])
  assert.ok(call('fix',...requests).every(r=>r.isError))
  assert.equal(fs.readFileSync(join(root,'outside'),'utf8'),'safe')
  assert.equal(fs.readFileSync(join(work,'keep'),'utf8'),'keep')
})
