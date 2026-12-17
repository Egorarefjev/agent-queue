const {contextBridge, ipcRenderer} = require('electron')
contextBridge.exposeInMainWorld('queue', {
  call: (action,data) => ipcRenderer.invoke('queue',action,data),
  listen: callback => ipcRenderer.on('progress',(_,run)=>callback(run)),
})
