import { app, BrowserWindow, dialog } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.HOME = mkdtempSync(join(tmpdir(),'queue-ui-'))
const first = join(process.env.HOME,'001.md'), second = join(process.env.HOME,'002.md')
writeFileSync(first,'First task')
writeFileSync(second,'depends: 001\nSecond task')
dialog.showOpenDialog = async ()=>({canceled:false,filePaths:[second,first]})
setTimeout(() => app.exit(1), 30000)
async function smoke() {
  app.on('web-contents-created', (_, contents) => {
    contents.on('console-message', (_, details) => console.log(details.message))
    contents.on('preload-error', (_, path, error) => console.error(path,error))
  })
  const {ready} = await import('../desktop/main.js')
  console.log('Loaded module')
  await ready
  console.log('Loaded window')
  const [window] = BrowserWindow.getAllWindows()
  const counts = await window.webContents.executeJavaScript(`
    (async () => {
      console.log(document.body.innerText, typeof window.queue)
      while (!document.querySelector('article')) await new Promise(resolve=>setTimeout(resolve,50))
      document.querySelector('article > button').click()
      document.querySelector('#add').click()
      const imported = [...document.querySelectorAll('article')][1]
      ;[...imported.querySelectorAll('button')].find(x=>x.textContent==='Импорт .md').click()
      while (document.querySelectorAll('article')[1].querySelectorAll('textarea').length !== 2) await new Promise(resolve=>setTimeout(resolve,50))
      document.querySelector('#opencodeConfig').value = 'custom-config'
      console.log('Saving draft')
      document.querySelector('#save').click()
      while (!document.querySelector('#state').textContent.includes('сохранён')) {
        await new Promise(resolve=>setTimeout(resolve,50))
      }
      const data = await window.queue.call('load')
      return {counts:data.queues.map(q=>q.tasks.length),imported:data.queues[1].tasks,config:data.opencodeConfig}
    })()
  `)
  assert.deepEqual(counts,{
    counts:[2,2],config:'custom-config',
    imported:[{id:'001',prompt:'First task',after:''},{id:'002',prompt:'Second task',after:'001'}],
  })
  app.exit(0)
}

smoke().catch(error => {
  console.error(error)
  app.exit(1)
})
