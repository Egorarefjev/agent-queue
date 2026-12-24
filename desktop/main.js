import { RunSeries } from '../src/run-series.js'
import { app, BrowserWindow, dialog, ipcMain, clipboard, shell } from 'electron'
import { join, dirname } from 'node:path'
import fs from 'node:fs'
import { homedir } from 'node:os'
import { acquireRunLock } from '../src/run-lock.js'
import { executeRun, pushQueue } from '../src/runner.js'
import { read, save, prepare, defaultWorkDirectory, defaultReportDirectory } from '../src/store.js'
import { readMarkdownTasks } from '../src/markdown.js'
import { listProfiles, saveProfile, deleteProfile } from '../src/profiles.js'
import { runView, updateRunSettings, removeRunSettings } from '../src/run-settings.js'
import { importLegacyConfig } from '../src/legacy-config.js'
import { renderPullRequest, renderReport } from '../src/report.js'
import { diagnostic } from '../src/journal.js'

const root = join(homedir(), '.agent-queue')
const draft = join(root,'draft.json')
const profiles = join(root,'profiles.json')
const file = id => join(root,id + '.json')
let window, pushing=false
const persist = run => save(file(run.id),run)
const series = new RunSeries(
  (id, options) => executeRun(root, id, {
    ...options, notify: run => window.webContents.send('progress', run),
  }),
  persist,
  waiting => window.webContents.send('waiting', waiting),
)

export const ready = app.whenReady().then(async () => {
  fs.mkdirSync(root,{recursive:true})
  window = new BrowserWindow({
    width:1320, height:880, minWidth:820, minHeight:620,
    webPreferences:{preload:join(import.meta.dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false},
  })
  window.webContents.setWindowOpenHandler(() => ({action:'deny'}))
  window.webContents.on('will-navigate', e => e.preventDefault())
  window.on('close', e => {
    if (series.active||pushing) {
      e.preventDefault()
      dialog.showErrorBox('Agent Queue',pushing?'Wait for push to finish.':'Pause the run before closing.')
    }
  })
  ipcMain.handle('queue',async (event, action, data) => {
    if (event.senderFrame !== window.webContents.mainFrame) throw Error('Unexpected frame')
    if (action === 'copy-error') { clipboard.writeText(diagnostic(data,Infinity)); return true }
    if (action === 'pick') return (await dialog.showOpenDialog(window,{properties:['openDirectory']})).filePaths[0]
    if (action === 'default-report-directory') return defaultReportDirectory
    if (['copy-pr-description','copy-report','open-reports','push-queue'].includes(action)) {
      if(typeof data?.id!=='string'||!/^[a-f0-9-]{36}$/.test(data.id)) throw Error('Invalid run ID')
      if(action==='push-queue') {
        if(series.active) throw Error('A run is already active')
        pushing=true
        try {return await pushQueue(root,data.id,data.queue)}
        finally {pushing=false}
      }
      const run=runView(root,read(file(data.id)))
      if(action==='copy-pr-description') {
        const queue=run.queues[data.queue]
        if(!Number.isInteger(data.queue)||!queue) throw Error('Invalid queue')
        clipboard.writeText(renderPullRequest(queue))
      } else if(action==='copy-report') clipboard.writeText(renderReport(run))
      else {
        const dir=run.reportPath?dirname(run.reportPath):(run.reportDirectory||defaultReportDirectory)
        fs.mkdirSync(dir,{recursive:true})
        const error=await shell.openPath(dir)
        if(error) throw Error(error)
      }
      return true
    }
    if (action === 'default-work-directory') return defaultWorkDirectory
    if (action === 'import-markdown') {
      const result = await dialog.showOpenDialog(window,{
        properties:['openFile','multiSelections'], filters:[{name:'Markdown',extensions:['md']}],
      })
      return result.canceled ? [] : readMarkdownTasks(result.filePaths)
    }
    if (action === 'import-config') {
      const result = await dialog.showOpenDialog(window,{
        properties:['openFile'], filters:[{name:'JSON',extensions:['json']}],
      })
      return result.canceled ? null : importLegacyConfig(JSON.parse(fs.readFileSync(result.filePaths[0],'utf8').replace(/^\uFEFF/,'')))
    }
    if (action === 'profiles') return listProfiles(profiles)
    if (action === 'save-profile') return saveProfile(profiles,data)
    if (action === 'delete-profile') return deleteProfile(profiles,data)
    if (action === 'validate') { prepare(data); return true }
    if (action === 'load') return fs.existsSync(draft) ? read(draft) : null
    if (action === 'save') return save(draft,data)
    if (action === 'history') return fs.readdirSync(root).filter(x=>/^[a-f0-9-]{36}\.json$/.test(x))
      .sort((a,b)=>fs.statSync(join(root,b)).mtimeMs-fs.statSync(join(root,a)).mtimeMs)
      .map(x=>runView(root,read(join(root,x))))
    if (action === 'update-run-settings') {
      const run=updateRunSettings(root,data.id,data.queue,data.settings)
      return run
    }
    if (action === 'delete-history') {
      if (series.active||pushing) throw Error('A run is already active')
      if (typeof data !== 'string' || !/^[a-f0-9-]{36}$/.test(data)) throw Error('Invalid run ID')
      const release = await acquireRunLock(root)
      try { fs.unlinkSync(file(data)); removeRunSettings(root,data); return true }
      finally { await release() }
    }
    if (action === 'pause' || action === 'skip') {
      if (series.active?.id === data.id) series.active.controller.abort(action)
      return
    }
    if (action === 'enqueue') return series.enqueue(data.after, prepare(data.config))
    if (action === 'cancel-waiting') return series.cancel(data)
    if (action === 'start') {
      if (series.active||pushing) throw Error('A run is already active')
      const run = prepare(data)
      persist(run)
      return series.start(run.id)
    }
    if (action === 'resume' && pushing) throw Error('A push is already active')
    if (action === 'resume') return series.start(data.id,data.retry,data.format)
  })
  await window.loadFile(join(import.meta.dirname,'index.html'))
})
