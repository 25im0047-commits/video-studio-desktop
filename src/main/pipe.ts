import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('framesOut', {
  begin: () => ipcRenderer.invoke('render:begin'),
  write: (i: number, b: ArrayBuffer) => ipcRenderer.invoke('render:frame', i, b),
  done: () => ipcRenderer.invoke('render:end'),
  fail: (e: string) => ipcRenderer.send('render:error', e),
})
