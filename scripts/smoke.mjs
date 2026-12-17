import { app, BrowserWindow } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.HOME = mkdtempSync(join(tmpdir(),'queue-ui-'))
setTimeout(() => app.exit(1), 30000)
try {
  await import('../desktop/main.js')
  const [window] = BrowserWindow.getAllWindows()
  const counts = await window.webContents.executeJavaScript(`
    (async () => {
      while (!document.querySelector('article')) await new Promise(resolve=>setTimeout(resolve,50))
      document.querySelector('article > button').click()
      document.querySelector('#add').click()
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
} catch (error) {
  console.error(error)
  app.exit(1)
}
