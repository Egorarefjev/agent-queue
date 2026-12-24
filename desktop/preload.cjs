const {contextBridge, ipcRenderer} = require('electron')
contextBridge.exposeInMainWorld('queue', {
  call: (action,data) => ipcRenderer.invoke('queue',action,data),
  waiting: callback => ipcRenderer.on('waiting',(_,groups)=>callback(groups)),
  listen: callback => ipcRenderer.on('progress',(_,run)=>callback(run)),
})
