import { app, BrowserWindow, dialog } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function log(message) {
  console.log(message)
  const file = process.env.AGENT_QUEUE_SMOKE_LOG
  if (file) appendFileSync(file,String(message)+'\n')
}
setTimeout(() => { log('Timed out waiting for the UI'); app.exit(1) }, 30000)

async function smoke() {
  log('Electron smoke script started')
  await app.whenReady()
  log('Electron ready')
  const home = mkdtempSync(join(tmpdir(),'queue-ui-'))
  process.env.HOME = home
  if (process.platform==='win32') process.env.USERPROFILE = home
  const first = join(home,'001.md'), second = join(home,'002.md'), config = join(home,'config.json')
  writeFileSync(first,'depends: already-done\nFirst task')
  writeFileSync(second,'depends: 001\nSecond task')
  writeFileSync(config,JSON.stringify({repo:home,base:'dev',model:'test/model',
    cli:join(home,'opencode.cmd'),env:{OPENCODE_CONFIG:join(home,'opencode.json')},
    setup:[['npm','ci']],checks:[['npm','test'],['node','-e','console.log("a b")']]}))
  log('Fixture created')
  dialog.showOpenDialog = async (_,options)=>({canceled:false,filePaths:options.filters[0].extensions.includes('json')?[config]:[second,first]})
  app.on('web-contents-created', (_, contents) => {
    contents.on('console-message', (_, details) => log(details.message))
    contents.on('preload-error', (_, path, error) => log(path+': '+error))
  })
  const {ready} = await import('../desktop/main.js')
  await ready
  log('Window loaded')
  const [window] = BrowserWindow.getAllWindows()
  const data = await window.webContents.executeJavaScript(`
    (async () => {
      const byId = id=>document.getElementById(id)
      const wait = async predicate => {while(!await predicate()) await new Promise(resolve=>setTimeout(resolve,25))}
      await wait(()=>document.querySelector('article'))
      byId('import-config').click()
      await wait(()=>byId('model').value==='test/model')
      byId('contextLimit').value='262144'; byId('contextLimit').dispatchEvent(new Event('input'))
      byId('fixContextThreshold').value='75'; byId('fixContextThreshold').dispatchEvent(new Event('input'))
      const work = byId('workDirectory')
      if (!work.value.endsWith('worktrees')) throw Error('Missing default worktree folder')
      work.value=byId('repo').value+'/custom-worktrees'; work.dispatchEvent(new Event('input'))
      const queue = document.querySelector('article')
      const name = queue.querySelector('.queue-heading input:not([type=checkbox])')
      name.value='Night'; name.dispatchEvent(new Event('input'))
      ;[...queue.querySelectorAll('button')].find(x=>x.textContent==='Импорт .md').click()
      await wait(()=>document.querySelectorAll('.task').length===2)
      if (!document.querySelector('.task-error').textContent.includes('already-done')) throw Error('Missing dependency not shown')
      const after = document.querySelector('.task-head label:nth-child(2) input')
      after.value=''; after.dispatchEvent(new Event('input'))
      if (document.querySelector('.task-error').textContent) throw Error('Stale dependency warning')
      byId('collapse-all').click()
      if (!document.querySelector('.task').closest('article').querySelector('.queue-actions').parentElement.hidden) throw Error('Queue not collapsed')
      byId('prettier-format').click()
      if(!byId('format').value.includes('{files}')) throw Error('Formatter preset missing placeholder')
      byId('profile-name').value='Kladit'
      byId('profile-save').click()
      await wait(()=>byId('profile-select').value==='Kladit')
      byId('model').value='different/model'; byId('model').dispatchEvent(new Event('input'))
      byId('profile-load').click()
      if(byId('model').value!=='test/model' || document.querySelectorAll('.task').length!==2) throw Error('Profile changed tasks or failed to restore settings')
      const checks = byId('checks').value
      byId('checks').value=''; byId('checks').dispatchEvent(new Event('input'))
      byId('start').click()
      await wait(()=>!byId('error').hidden)
      if (!byId('error').textContent.includes('команду проверки') || byId('editor').hidden) throw Error('Bad validation state')
      byId('checks').value=checks; byId('checks').dispatchEvent(new Event('input'))
      await wait(async()=>{const draft=await window.queue.call('load');return draft?.checks===checks && draft?.queues[0].tasks[0].after==='' && draft?.queues[0].name==='Night' && draft?.queues[0].collapsed===true})
      return window.queue.call('load')
    })()
  `)
  assert.equal(data.queues[0].name,'Night')
  assert.deepEqual(data.queues[0].tasks,[{id:'001',prompt:'First task',after:''},{id:'002',prompt:'Second task',after:'001'}])
  assert.equal(data.workDirectory,home+'/custom-worktrees')
  assert.equal(data.contextLimit,'262144')
  assert.match(data.format,/prettier.*\{files\}/)
  assert.equal(data.fixContextThreshold,'75')
  assert.equal(data.opencodeConfig,join(home,'opencode.json'))
  assert.equal(data.checks,'["npm","test"]\n["node","-e","console.log(\\"a b\\")"]')
  log('Draft imported, edited and saved')
  const reloaded = new Promise(resolve=>window.webContents.once('did-finish-load',resolve))
  window.reload()
  await reloaded
  const restored = await window.webContents.executeJavaScript(`
    (async()=>{
      while(!document.querySelector('.task')) await new Promise(resolve=>setTimeout(resolve,25))
      while(![...document.querySelector('#profile-select').options].some(o=>o.value==='Kladit')) await new Promise(resolve=>setTimeout(resolve,25))
      if(!document.querySelector('#format').value.includes('{files}')) throw Error('Formatter settings not restored')
      if(document.querySelector('#contextLimit').value!=='262144' || document.querySelector('#fixContextThreshold').value!=='75') throw Error('Context settings not restored')
      return {workDirectory:document.querySelector('#workDirectory').value, model:document.querySelector('#model').value, checks:document.querySelector('#checks').value,
        name:document.querySelector('.queue-heading input:not([type=checkbox])').value, tasks:document.querySelectorAll('.task').length, collapsed:document.querySelector('.queue-actions:not(.compact-actions)').parentElement.hidden}
    })()
  `)
  assert.deepEqual(restored,{workDirectory:data.workDirectory,model:'test/model',checks:data.checks,name:'Night',tasks:2,collapsed:true})
  log('Reload restored the draft')
  const now=Date.now(), id='12345678-1234-1234-1234-123456789abc'
  const run={id,repo:home,model:'test/model',queues:[{name:'Night',branch:'queue/test',tasks:[
    {id:'001',state:'completed',needs:[],calls:[],results:[]},
    {id:'002',state:'running',needs:['001'],phase:'build',started:now-6000,work:home,
      timeline:[{name:'plan',started:now-6000,finished:now-4000},{name:'build',started:now-4000}],
      calls:[{role:'build',session:'ses_test',compactions:{count:2,at:now-1000},journal:[{at:now-1000,kind:'tool',name:'edit',file:'src/file.js'}],started:now-4000,lastOutputAt:now-1000,lastTool:{name:'edit',at:now-1000},
        steps:1,tokens:{input:10,output:20},samples:[{step:1,at:now-1000,input:10,output:20}]}],results:[]},
  ]}]}
  writeFileSync(join(home,'.agent-queue',id+'.json'),JSON.stringify(run))
  await window.webContents.executeJavaScript(`document.getElementById('history').click()`)
  await window.webContents.executeJavaScript(`
    (async()=>{
      while(!document.querySelector('.run-queue')) await new Promise(resolve=>setTimeout(resolve,25))
      if(!document.querySelector('.progress-caption').textContent.includes('50%')) throw Error('Wrong progress')
      if(!document.querySelector('.run-task:nth-of-type(2)').textContent.includes('Сжатия: 2')) throw Error('Compaction count missing')
      document.querySelector('.journal').open=true
      while(!document.querySelector('.journal-row')) await new Promise(resolve=>setTimeout(resolve,25))
      if(!document.querySelector('.journal-row').textContent.includes('src/file.js')) throw Error('Tool journal missing path')
    })()
  `)
  await window.webContents.executeJavaScript(`
    (()=>{
      const details=document.querySelector('.run-task details')
      details.open=true
      if(!document.querySelector('.timeline-track') || !document.querySelector('.token-chart')) throw Error('Missing graphs')
      const queue=document.querySelector('.run-queue')
      queue.open=false
      if(queue.open) throw Error('Queue did not close')
    })()
  `)
  window.webContents.send('progress', run)
  await window.webContents.executeJavaScript(`
    (async()=>{
      while(!document.querySelector('.call-heading')?.textContent.includes('002')) await new Promise(resolve=>setTimeout(resolve,25))
      if(document.querySelector('.run-queue').open) throw Error('Collapsed state lost on update')
      document.querySelector('.run-queue').open=true
      if(!document.querySelector('.metric-grid').textContent.includes('20')) throw Error('Missing live step metrics')
      const timer=document.querySelector('.call-heading .clock')
      const before=timer.textContent
      const deadline=Date.now()+5000
      while(timer.textContent===before && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,100))
      if(timer.textContent===before) throw Error('Live timer not ticking')
    })()
  `)
  log('Progress overview rendered')
  app.exit(0)
}
smoke().catch(error => { log(error.stack || String(error)); app.exit(1) })
