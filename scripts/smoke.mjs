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
      const checks = byId('checks').value
      byId('checks').value=''; byId('checks').dispatchEvent(new Event('input'))
      byId('start').click()
      await wait(()=>!byId('error').hidden)
      if (!byId('error').textContent.includes('команду проверки') || byId('editor').hidden) throw Error('Bad validation state')
      byId('checks').value=checks; byId('checks').dispatchEvent(new Event('input'))
      await wait(async()=>{const draft=await window.queue.call('load');return draft?.checks===checks && draft?.queues[0].tasks[0].after==='' && draft?.queues[0].name==='Night'})
      return window.queue.call('load')
    })()
  `)
  assert.equal(data.queues[0].name,'Night')
  assert.deepEqual(data.queues[0].tasks,[{id:'001',prompt:'First task',after:''},{id:'002',prompt:'Second task',after:'001'}])
  assert.equal(data.workDirectory,home+'/custom-worktrees')
  assert.equal(data.opencodeConfig,join(home,'opencode.json'))
  assert.equal(data.checks,'["npm","test"]\n["node","-e","console.log(\\"a b\\")"]')
  log('Draft imported, edited and saved')
  const reloaded = new Promise(resolve=>window.webContents.once('did-finish-load',resolve))
  window.reload()
  await reloaded
  const restored = await window.webContents.executeJavaScript(`
    (async()=>{
      while(!document.querySelector('.task')) await new Promise(resolve=>setTimeout(resolve,25))
      return {workDirectory:document.querySelector('#workDirectory').value, model:document.querySelector('#model').value, checks:document.querySelector('#checks').value,
        name:document.querySelector('.queue-heading input:not([type=checkbox])').value, tasks:document.querySelectorAll('.task').length}
    })()
  `)
  assert.deepEqual(restored,{workDirectory:data.workDirectory,model:'test/model',checks:data.checks,name:'Night',tasks:2})
  log('Reload restored the draft')
  app.exit(0)
}
smoke().catch(error => { log(error.stack || String(error)); app.exit(1) })
