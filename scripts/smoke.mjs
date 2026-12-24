import { app, BrowserWindow, dialog, clipboard } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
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
      if(!byId('settings').hidden) throw Error('Settings visible in editor')
      byId('settings-tab').click()
      if(byId('settings').hidden || !byId('editor').hidden || !byId('monitor').hidden) throw Error('Settings tab did not open')
      byId('import-config').click()
      await wait(()=>byId('model').value==='test/model')
      byId('contextLimit').value='262144'; byId('contextLimit').dispatchEvent(new Event('input'))
      byId('fixContextThreshold').value='75'; byId('fixContextThreshold').dispatchEvent(new Event('input'))
      const reports=byId('reportDirectory')
      if(!reports.placeholder.endsWith('reports')) throw Error('Missing default report folder')
      reports.value=byId('repo').value+'/custom-reports';reports.dispatchEvent(new Event('input'))
      const work = byId('workDirectory')
      if (!work.value.endsWith('worktrees')) throw Error('Missing default worktree folder')
      work.value=byId('repo').value+'/custom-worktrees'; work.dispatchEvent(new Event('input'))
      byId('editor-tab').click()
      if(!byId('settings').hidden || byId('editor').hidden) throw Error('Editor tab did not reopen')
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
      const switchTo=name=>{
        byId('profile-select').value=name
        byId('profile-select').dispatchEvent(new Event('change'))
      }
      const changeField=(id,value)=>{
        byId(id).value=value;byId(id).dispatchEvent(new Event('input'))
      }
      // Save another profile with distinct settings, without changing defaults.
      changeField('profile-name','Agent')
      changeField('instructions','Shared guidance')
      changeField('planPrompt','Plan guidance')
      changeField('buildPrompt','Build guidance')
      changeField('fixPrompt','Fix guidance')
      changeField('reviewPrompt','Review guidance')
      changeField('model','different/model')
      changeField('repo',byId('repo').value+'/agent')
      changeField('base','feature')
      changeField('contextLimit','65536')
      changeField('checks','node --test')
      byId('push').checked=true;byId('push').dispatchEvent(new Event('input'))
      byId('profile-save').click()
      await wait(()=>byId('profile-select').value==='Agent')
      switchTo('Kladit')
      if(byId('planPrompt').value||byId('instructions').value) throw Error('Prompts leaked across profiles')
      if(byId('model').value!=='test/model'||byId('base').value!=='dev'||byId('contextLimit').value!=='262144'||byId('push').checked) throw Error('Profile settings did not switch')
      switchTo('Agent')
      if(byId('model').value!=='different/model'||!byId('repo').value.endsWith('/agent')||byId('checks').value!=='node --test'||!byId('push').checked) throw Error('Second profile not restored')
      if(selected().queues[0].settings.model!=='test/model') throw Error('Viewing a profile changed default queue settings')
      changeField('model','unsaved/model')
      if(!byId('profile-notice').textContent.includes('несохранённые')||selected().queues[0].settings.model!=='test/model') throw Error('Unsaved edit leaked into default settings')
      const confirmOriginal=window.confirm
      window.confirm=()=>false
      switchTo('Kladit')
      if(byId('profile-select').value!=='Agent'||byId('model').value!=='unsaved/model') throw Error('Cancelled switch lost edits')
      window.confirm=()=>true
      switchTo('')
      window.confirm=confirmOriginal
      if(byId('model').value!=='test/model'||byId('contextLimit').value!=='262144'||document.querySelectorAll('.task').length!==2) throw Error('Default settings or tasks changed')
      switchTo('Agent')
      if(byId('model').value!=='different/model') throw Error('Unsaved edit was persisted')
      switchTo('')
      const checks = byId('checks').value
      byId('checks').value=''; byId('checks').dispatchEvent(new Event('input'))
      byId('start').click()
      await wait(()=>!byId('error').hidden)
      if (!byId('error').textContent.includes('команду проверки') || byId('editor').hidden) throw Error('Bad validation state')
      byId('checks').value=checks; byId('checks').dispatchEvent(new Event('input'))
      await wait(async()=>{const draft=await window.queue.call('load');return draft?.checks===checks && draft?.queues[0].tasks[0].after==='' && draft?.queues[0].name==='Night' && draft?.queues[0].collapsed===true})
      const assignment=document.querySelector('.queue-profile select')
      assignment.value='Agent';assignment.dispatchEvent(new Event('change'))
      if(byId('profile-select').value!=='Agent'||byId('model').value!=='different/model'||selected().queues[0].settings.model!=='different/model') throw Error('Assigned profile not displayed or applied')
      const settings=selected().queues[0].settings
      if(settings.instructions!=='Shared guidance'||settings.planPrompt!=='Plan guidance'||settings.fixPrompt!=='Fix guidance'||settings.buildPrompt!=='Build guidance'||settings.reviewPrompt!=='Review guidance') throw Error('Missing profile prompts')
      assignment.value='Kladit';assignment.dispatchEvent(new Event('change'))
      if(byId('profile-select').value!=='Kladit'||byId('model').value!=='test/model') throw Error('Assignment did not display settings')
      switchTo('Agent')
      if(selected().queues[0].settings.model!=='test/model') throw Error('Viewing profile changed assigned queue')
      await wait(async()=> (await window.queue.call('load')).queues[0].profile==='Kladit')
      return window.queue.call('load')
    })()
  `)
  assert.equal(data.queues[0].name,'Night')
  assert.equal(data.queues[0].profile,'Kladit')
  assert.deepEqual(data.queues[0].tasks,[{id:'001',prompt:'First task',after:''},{id:'002',prompt:'Second task',after:'001'}])
  assert.equal(data.workDirectory,home+'/custom-worktrees')
  assert.equal(data.reportDirectory,home+'/custom-reports')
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
      if(!document.querySelector('#reportDirectory').value.endsWith('custom-reports')) throw Error('Report folder not restored')
      if(!document.querySelector('#format').value.includes('{files}')) throw Error('Formatter settings not restored')
      if(document.querySelector('#contextLimit').value!=='262144' || document.querySelector('#fixContextThreshold').value!=='75') throw Error('Context settings not restored')
      return {workDirectory:document.querySelector('#workDirectory').value, model:document.querySelector('#model').value, checks:document.querySelector('#checks').value,
        name:document.querySelector('.queue-heading input:not([type=checkbox])').value, tasks:document.querySelectorAll('.task').length, collapsed:document.querySelector('.queue-actions:not(.compact-actions)').parentElement.hidden}
    })()
  `)
  assert.deepEqual(restored,{workDirectory:data.workDirectory,model:'test/model',checks:data.checks,name:'Night',tasks:2,collapsed:true})
  log('Reload restored the draft')
  const now=Date.now(), id='12345678-1234-1234-1234-123456789abc'
  const run={id,repo:home,base:'dev',model:'test/model',checks:[['npm','test']],queues:[{name:'Night',profile:'Agent',branch:'queue/test',tasks:[
    {id:'001',state:'completed',needs:[],calls:[],results:[]},
    {id:'002',state:'running',needs:['001'],phase:'build',started:now-6000,work:home,
      timeline:[{name:'plan',started:now-6000,finished:now-4000},{name:'build',started:now-4000}],
      calls:[{role:'build',session:'ses_test',compactions:{count:2,at:now-1000},journal:[{at:now-1500,kind:'tool',name:'skill',skill:'golang-pro',loaded:true},{at:now-1000,kind:'tool',name:'edit',file:'src/file.js'},{at:now-2000,kind:'error',error:'full diagnostic token=private'}],started:now-4000,lastOutputAt:now-1000,lastTool:{name:'edit',at:now-1000},
        steps:1,tokens:{input:10,output:20},samples:[{step:1,at:now-1000,input:10,output:20}]}],results:[]},
  ]}]}
  writeFileSync(join(home,'.agent-queue',id+'.json'),JSON.stringify(run))
  await window.webContents.executeJavaScript(`document.getElementById('history').click()`)
  await window.webContents.executeJavaScript(`
    (async()=>{
      const wait=async predicate=>{while(!predicate()) await new Promise(resolve=>setTimeout(resolve,25))}
      await wait(()=>document.querySelector('.history-list tbody tr'))
      if(document.querySelector('.report-card')) throw Error('History must be compact by default')
      if(!document.querySelector('.history-list').textContent.includes('Приостановлен')) throw Error('Archived running task looks active')
      document.querySelector('.history-actions button').click()
      await wait(()=>document.querySelector('.active-task'))
      if(!document.querySelector('.progress-caption').textContent.includes('50%')) throw Error('Wrong progress')
      if(!document.querySelector('.active-metrics').textContent.includes('Сжатий контекста2')) throw Error('Compaction count missing')
      document.querySelector('.journal').open=true
      await wait(()=>document.querySelector('.journal-row'))
      if(!document.querySelector('.journal-row').textContent.includes('src/file.js')) throw Error('Tool journal missing path')
      if(!document.querySelector('.journal').textContent.includes('golang-pro · Загружен')) throw Error('Missing loaded skill')
      document.querySelector('.journal-error .copy-error').click()
      await wait(()=>document.getElementById('copy-status').textContent==='Скопировано')
      if(!document.querySelector('.token-chart') || !document.querySelector('.timeline-track')) throw Error('Missing graphs')
      if(!document.querySelector('.call-card').textContent.includes('Сгенерировано за вызов20')) throw Error('Token labels missing')
      ;[...document.querySelectorAll('button')].find(x=>x.textContent==='Настройки запуска').click()
      const byId=id=>document.getElementById(id)
      const settingsDialog=byId('run-settings-dialog')
      if(!settingsDialog.open)throw Error('Run settings dialog did not open')
      const budget=[...settingsDialog.querySelectorAll('label')].find(l=>l.textContent.includes('Максимум попыток')).querySelector('input')
      budget.value='5'
      const prompts=settingsDialog.querySelector('details')
      prompts.open=true
      prompts.querySelector('button').click()
      const promptField=name=>prompts.querySelector('textarea[name='+name+']')
      if(promptField('buildPrompt').value!=='Build guidance') throw Error('Profile prompts not loaded')
      promptField('reviewPrompt').value='Custom review'
      byId('run-settings-save').click()
      await wait(()=>!settingsDialog.open)
      const updated=(await window.queue.call('history')).find(r=>r.id==='12345678-1234-1234-1234-123456789abc')
      const saved=updated.queues[0].settings
      if(saved.instructions!=='Shared guidance'||saved.planPrompt!=='Plan guidance'||saved.fixPrompt!=='Fix guidance'||saved.buildPrompt!=='Build guidance'||saved.reviewPrompt!=='Custom review'||saved.model!=='test/model') throw Error('Run prompts not isolated')
      if(updated.queues[0].settings.maxFixAttempts!==5||updated.queues[0].tasks[0].state!=='completed')throw Error('Settings edit lost progress')
    })()
  `)
  assert.match(clipboard.readText(),/full diagnostic token=\[redacted\]/)
  assert.doesNotMatch(clipboard.readText(),/private/)
  await window.webContents.executeJavaScript(`
    (async()=>{
      const button=[...document.querySelectorAll('button')].find(x=>x.textContent==='Копировать описание PR')
      if(!button) throw Error('PR copy action missing')
      button.click()
      while(document.getElementById('copy-status').textContent!=='Описание PR скопировано') await new Promise(resolve=>setTimeout(resolve,25))
    })()
  `)
  assert.match(clipboard.readText(),/## Изменения/)
  assert.match(clipboard.readText(),/001/)
  assert.doesNotMatch(clipboard.readText(),/full diagnostic/)
  await window.webContents.executeJavaScript(`busy=true;liveView()`)
  window.webContents.send('progress', run)
  await window.webContents.executeJavaScript(`
    (async()=>{
      while(!document.querySelector('.current-operation')) await new Promise(resolve=>setTimeout(resolve,25))
      if(!document.querySelector('.current-operation').textContent.includes('Разработка №1')) throw Error('Attempt number missing')
      const timer=document.querySelector('.current-operation .clock')
      const before=timer.textContent
      const deadline=Date.now()+5000
      while(timer.textContent===before && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,100))
      if(timer.textContent===before) throw Error('Live timer not ticking')
      busy=false
      await historyView()
    })()
  `)
  const deleted=await window.webContents.executeJavaScript(`window.queue.call('delete-history', '${id}')`)
  assert.equal(deleted,true)
  assert.equal(existsSync(join(home,'.agent-queue',id+'.json')),false)
  assert.equal(existsSync(first),true)
  log('Active dashboard, history, token labels and safe history deletion verified')
  app.exit(0)
}
smoke().catch(error => { log(error.stack || String(error)); app.exit(1) })
