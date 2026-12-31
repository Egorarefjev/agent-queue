import test from 'node:test'
import assert from 'node:assert/strict'
import { opencode, opencodeInvocation } from '../src/opencode.js'

test('OpenCode JSON stream uses stdin and resumes only the developer', async () => {
  const task = {work:process.cwd(),calls:[]}
  const run = {queues:[{tasks:[task]}],model:'mock'}
  const script = `
    const text = require('node:fs').readFileSync(0,'utf8')
    const args = process.argv
    const sessionID = args.includes('--session') ? args[args.indexOf('--session')+1]
      : args.includes('plan') ? 'review' : 'developer'
    const send = (type,part) => console.log(JSON.stringify({type,part,sessionID}))
    send('tool_use',{tool:'read'})
    send('step_finish',{tokens:{input:15,cache:{read:2}}})
    send('text',{text})
  `
  for (const role of ['build','fix','review']) {
    const reply = await opencode({task,run,role,prompt:'hello',save(){}},[process.execPath,'-e',script,'--'])
    assert.equal(reply,'hello')
  }
  assert.deepEqual(task.calls.map(c=>c.session),['developer','developer','review'])
  assert.equal(task.session,'developer')
  assert.equal(task.calls[0].tokens.cacheRead,2)
  assert.equal(task.calls[0].tools['tool:read'],1)
  assert.equal(task.calls[0].samples[0].input,15)
  assert.equal(task.calls[0].samples[0].cacheRead,2)
  assert.equal(task.calls[0].lastTool.name,'read')
  assert.equal(task.calls[0].lastEvent.kind,'text')
  assert.ok(task.calls[0].finished >= task.calls[0].started)
})

test('passes explicit provider config and data directory only to OpenCode', async () => {
  const task = {work:process.cwd(),calls:[]}
  const run = {queues:[{tasks:[task]}],model:'mock',opencodeConfig:'/custom/opencode.json',opencodeData:'/custom/data'}
  const script = `
    const {OPENCODE_CONFIG, XDG_DATA_HOME, OPENCODE_CONFIG_CONTENT} = process.env
    console.log(JSON.stringify({type:'text',sessionID:'developer',part:{text:JSON.stringify({
      OPENCODE_CONFIG,XDG_DATA_HOME,permission:JSON.parse(OPENCODE_CONFIG_CONTENT).permission
    })}}))
  `
  const result = JSON.parse(await opencode({task,run,role:'build',prompt:'hello',save(){}},[process.execPath,'-e',script,'--']))
  assert.equal(result.OPENCODE_CONFIG,run.opencodeConfig)
  assert.equal(result.XDG_DATA_HOME,run.opencodeData)
  assert.equal(result.permission.bash,'deny')
})

test('uses the old Windows .cmd launcher with safe fixed arguments',()=>{
  const launcher = 'G:/AI/OpenCode/opencode.cmd'
  const args = [launcher,'run','--model','polystrata/qwen4-35b-a3b-ud-q6_k_xl']
  assert.deepEqual(opencodeInvocation(args,true),{
    args:['cmd.exe','/d','/v:off','/s','/c',args.join(' ')],windowsVerbatimArguments:true,
  })
  assert.throws(()=>opencodeInvocation([launcher,'run','evil&whoami'],true),/special characters/)
  assert.deepEqual(opencodeInvocation(['G:/My Tools/opencode.exe','run'],true),{args:['G:/My Tools/opencode.exe','run']})
})

test('Windows launcher receives prompt and flags through cmd', {skip:process.platform !== 'win32'}, async t=>{
  const {mkdtemp, writeFile, rm} = await import('node:fs/promises')
  const {tmpdir} = await import('node:os')
  const {join} = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(),'queue-launch-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await writeFile(join(dir,'mock.cmd'),'@echo off\r\nnode "%~dp0mock.cjs" %*\r\n')
  await writeFile(join(dir,'mock.cjs'),`
    const text = require('node:fs').readFileSync(0,'utf8')
    console.log(JSON.stringify({type:'text',sessionID:'developer',part:{text:text+'|'+process.argv.slice(2).join(' ')}}))
  `)
  const task = {work:dir,calls:[]}
  const run = {queues:[{tasks:[task]}],model:'mock'}
  const result = await opencode({task,run,role:'build',prompt:'hello & world',save(){}},['.\\\\mock.cmd'])
  assert.equal(result,'hello & world|run --format json --model mock --agent build')
})

test('continuous reasoning still publishes activity before the call ends',async()=>{
  const task={work:process.cwd(),calls:[]}
  const run={queues:[{tasks:[task]}],model:'mock'}
  const script=`
    const send=(type,part)=>console.log(JSON.stringify({type,part,sessionID:'developer'}))
    send('step_start',{})
    let count=0
    const timer=setInterval(()=>{
      send('reasoning',{text:'thinking'})
      if(++count===15){
        clearInterval(timer)
        send('text',{text:'done'})
        send('step_finish',{tokens:{total:900}})
      }
    },200)
  `
  let notified=false
  await opencode({task,run,role:'build',prompt:'hello',save(){
    const c=task.calls[0]
    if(c.lastEvent?.kind==='reasoning' && !c.finished) notified=true
  }},[process.execPath,'-e',script,'--'])
  assert.ok(notified)
  assert.equal(task.calls[0].stepOpen,false)
  assert.equal(task.calls[0].success,true)
})

test('completed call records explicit session compactions and safe tool metadata',async()=>{
  const task={work:process.cwd(),calls:[]}
  const run={queues:[{tasks:[task]}],model:'mock'}
  const script=`
    if(process.argv[1]==='session'){
      console.log(JSON.stringify({info:{id:'ses_mock'},messages:[{type:'compaction',id:'a',status:'completed',summary:'private transcript'}]}))
    }else{
      const send=(type,part)=>console.log(JSON.stringify({type,part,sessionID:'ses_mock'}))
      send('tool_use',{tool:'read',state:{input:{filePath:'src/file.js'},output:'private file contents'}})
      send('text',{text:'done'})
    }
  `
  assert.equal(await opencode({task,run,role:'build',prompt:'hello',save(){}},[process.execPath,'-e',script,'--']),'done')
  assert.equal(task.calls[0].compactions.count,1)
  assert.equal(task.calls[0].journal[0].name,'read')
  assert.doesNotMatch(JSON.stringify(task.calls[0]),/private transcript|private file contents/)
})

test('OpenCode reports typed errors and never accepts a cut-off approval',async()=>{
  for(const [event,expected] of [
    [{type:'error',error:{data:{message:'maximum context length exceeded token=hidden'}}},'CONTEXT_OVERFLOW'],
    [{type:'error',message:'session not found'},'SESSION_MISSING'],
    [{type:'error',message:'socket hang up'},'TRANSIENT'],
    [{type:'error',error:{data:{message:'server error',responseBody:JSON.stringify({message:'cudaMemGetInfo: out of memory'})}}},'CUDA_OOM'],
    [{type:'error',message:'out of memory'},undefined],
    [{type:'step_start',sessionID:'review'},undefined],
  ]) {
    const task={work:process.cwd(),calls:[]}
    const run={queues:[{tasks:[task]}],model:'mock'}
    const script='console.log(JSON.stringify({type:"text",sessionID:"review",part:{text:"APPROVE"}}));console.log('+JSON.stringify(JSON.stringify(event))+')'
    await assert.rejects(opencode({task,run,role:'review',prompt:'hello',save(){}},[process.execPath,'-e',script,'--']),error=>error.code===expected)
    assert.doesNotMatch(JSON.stringify(task.calls),/hidden/)
    assert.ok(!task.calls[0].success)
  }
})

test('long productive calls pass the old step cap, stalled ones still stop',async()=>{
  for(const progress of [true,false]){
    const task={work:process.cwd(),calls:[]}
    const run={queues:[{tasks:[task]}],model:'mock'}
    const script=`
      const send=(type,part)=>console.log(JSON.stringify({type,part,sessionID:'test'}))
      for(let i=0;i<125;i++){
        send('tool_use',{tool:'read',state:{input:{filePath:'file'+(${progress}?i:0)}}})
        send('step_finish',{})
      }
      send('text',{text:'done'})
    `
    const result=opencode({task,run,role:'build',prompt:'hello',save(){}},[process.execPath,'-e',script,'--'])
    if(progress) assert.equal(await result,'done')
    else await assert.rejects(result,/Repeated steps/)
  }
})

test('failed tools with varying inputs cannot mask a loop',async()=>{
  const task={work:process.cwd(),calls:[]}
  const run={queues:[{tasks:[task]}],model:'mock'}
  const script=`
    const send=(type,part)=>console.log(JSON.stringify({type,part,sessionID:'test'}))
    for(let i=0;i<125;i++){
      send('tool_use',{tool:'read',state:{status:'error',input:{filePath:'file'+i},error:'missing'}})
      send('step_finish',{})
    }
    send('text',{text:'done'})
  `
  await assert.rejects(opencode({task,run,role:'build',prompt:'hello',save(){}},[process.execPath,'-e',script,'--']),{code:'TOOL_LOOP'})
})

test('intermediate narration does not swallow the final check request',async()=>{
  const task={work:process.cwd(),calls:[]}
  const run={queues:[{tasks:[task]}],model:'mock'}
  const script=`
    const send=(type,part)=>console.log(JSON.stringify({type,part,sessionID:'test'}))
    send('step_start',{})
    send('text',{text:'Inspecting code'})
    send('tool_use',{tool:'read',state:{input:{filePath:'a'}}})
    send('step_finish',{})
    send('step_start',{})
    send('text',{text:'CHECK 0'})
    send('step_finish',{reason:'stop'})
  `
  assert.equal(await opencode({task,run,role:'build',prompt:'hello',save(){}},[process.execPath,'-e',script,'--']),'CHECK 0')
})

test('allows built-in output-limit continuation but rejects a terminal truncation',async()=>{
  for(const continueRun of [false,true]) {
    const task={work:process.cwd(),calls:[]}
    const run={queues:[{tasks:[task]}],model:'mock'}
    const script=`
      const send=(type,part)=>console.log(JSON.stringify({type,part,sessionID:'review'}))
      send('step_start',{})
      send('text',{text:${continueRun}?'MAJOR: Fix the missing constraint':'APPROVE'})
      send('step_finish',{reason:'length',tokens:{input:70,output:6,reasoning:4,cache:{read:30,write:0}}})
      if(${continueRun}) {
        send('step_start',{})
        send('text',{text:'CHANGES_REQUIRED'})
        send('step_finish',{reason:'stop'})
      }
    `
    const result=opencode({task,run,role:'review',prompt:'hello',save(){}},[process.execPath,'-e',script,'--'])
    if(continueRun) {
      assert.equal(await result,'MAJOR: Fix the missing constraint\nCHANGES_REQUIRED')
      assert.equal(task.calls[0].samples[0].total,110)
      assert.equal(task.calls[0].steps,2)
    } else {
      await assert.rejects(result,/output limit/)
      assert.ok(!task.calls[0].success)
    }
  }
})

test('detects the CLI version and isolates V2 without adding unsupported V1 flags',async()=>{
  const {opencodeCommand}=await import('../src/opencode.js')
  for(const [version,flags] of [['1.19.6',[]],['opencode v2.6.6',['--standalone']]]) {
    const command=[process.execPath,'-e','console.log('+JSON.stringify(version)+')','--']
    assert.deepEqual(await opencodeCommand(command,process.cwd()),[...command,...flags])
  }
  await assert.rejects(opencodeCommand([process.execPath,'-e','console.log("unknown")','--'],process.cwd()),/Cannot determine/)
})

test('only v2 build forks the successful plan, and the parent cannot become the developer',async ()=>{
  const script=`
    const text=require('node:fs').readFileSync(0,'utf8')
    const args=process.argv.slice(1)
    if(args.includes('run')) console.log(JSON.stringify({type:'text',sessionID:text==='reuse'?'ses_plan':'child',part:{text:JSON.stringify({text,args})}}))
  `
  for(const [role,v2,short] of [['build',true,'start'],['build',false,'start'],['review',true,'start'],['fix',true,'start'],['build',true,'reuse']]){
    const task={work:process.cwd(),calls:[{role:'plan',success:true,model:'mock',session:'ses_plan'}]}
    const run={queues:[{tasks:[task]}],model:'mock'}
    const reply=opencode({task,run,role,prompt:'full',fork:{session:'ses_plan',prompt:short},save(){}},
      [process.execPath,'-e',script,'--',...(v2?['--standalone']:[])])
    if(short==='reuse'){
      await assert.rejects(reply,/Unexpected OpenCode session/)
      assert.equal(task.session,undefined)
      continue
    }
    const {text,args}=JSON.parse(await reply)
    const inherited=v2 && role==='build'
    assert.equal(text,inherited?'start':'full')
    assert.equal(args.includes('--fork'),inherited)
    assert.equal(args.includes('--session'),inherited)
    assert.equal(task.calls.at(-1).forkedFrom,inherited?'ses_plan':undefined)
    if(inherited){
      assert.equal(args[args.indexOf('--session')+1],'ses_plan')
      assert.equal(task.session,'child')
    }
  }
})

test('OpenCode v2 missing fork source signals a fresh build',async ()=>{
  const task={work:process.cwd(),calls:[{role:'plan',success:true,model:'mock',session:'ses_plan'}]}
  const run={queues:[{tasks:[task]}],model:'mock'}
  const script=`console.log(JSON.stringify({type:'error',sessionID:'',error:{type:'unknown',message:'Session not found'}}))`
  await assert.rejects(opencode({task,run,role:'build',prompt:'full',fork:{session:'ses_plan',prompt:'start'},save(){}},
    [process.execPath,'-e',script,'--','--standalone']),{code:'FORK_UNAVAILABLE'})
  assert.equal(task.session,undefined)
})

test('textual tool markup cannot approve a review or create a skill event',async()=>{
  for(const verdict of ['', '\nAPPROVE']) {
    const task={work:process.cwd(),calls:[]}
    const run={queues:[{tasks:[task]}],model:'mock'}
    const script=`
      const send=text=>console.log(JSON.stringify({type:'text',sessionID:'review',part:{text}}))
      send('<atem:func')
      send('tion_calls><skill/></atem:function_calls>'+ ${JSON.stringify(verdict)})
    `
    await assert.rejects(opencode({task,run,role:'review',prompt:'review',save(){}},
      [process.execPath,'-e',script,'--']),{code:'TEXT_TOOL_CALL'})
    assert.deepEqual(task.calls[0].tools,{})
    assert.ok(!task.calls[0].success)
  }
})
