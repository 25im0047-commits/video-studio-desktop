import { contextBridge, ipcRenderer, webUtils } from 'electron'
contextBridge.exposeInMainWorld('studio', {
  call: (action: string, data: any, project?: string, section?: string) =>
    ipcRenderer.invoke('studio', action, data, project, section),
  dragStudio: () => ipcRenderer.send('drag-studio'),
  dragMovie: (key: string) => ipcRenderer.send('movie-drag', key),
  drop: (files: File[], project?: string, section?: string) =>
    ipcRenderer.invoke(
      'studio',
      'drop',
      files.map(f => webUtils.getPathForFile(f)).filter(Boolean),
      project,
      section,
    ),
  on: (fn: (event: string, value: any) => void) => {
    const handler = (_e: unknown, key: string, v: any) => fn(key, v)
    ipcRenderer.on('update', handler)
    return () => ipcRenderer.removeListener('update', handler)
  },
})
