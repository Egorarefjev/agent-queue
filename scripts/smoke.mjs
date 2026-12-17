import { app, BrowserWindow } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.HOME = mkdtempSync(join(tmpdir(),'queue-ui-'))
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
      console.log('Saving draft')
      document.querySelector('#save').click()
      while (!document.querySelector('#state').textContent.includes('сохранён')) {
        await new Promise(resolve=>setTimeout(resolve,50))
      }
      const data = await window.queue.call('load')
      return data.queues.map(q=>q.tasks.length)
    })()
  `)
  assert.deepEqual(counts,[2,1])
  app.exit(0)
}

smoke().catch(error => {
  console.error(error)
  app.exit(1)
})
