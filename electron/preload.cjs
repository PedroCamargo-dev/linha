const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('linha', {
  isDesktop: true,
  openAudio: () => ipcRenderer.invoke('dialog:openAudio'),
  readFile: (p) => ipcRenderer.invoke('fs:read', p),
  appInfo: () => ipcRenderer.invoke('app:info'),
  saveProject: (payload) => ipcRenderer.invoke('project:save', payload),
  openProject: () => ipcRenderer.invoke('project:open'),
  demucs: {
    check: () => ipcRenderer.invoke('demucs:check'),
    separate: (opts) => ipcRenderer.invoke('demucs:separate', opts),
    cancel: () => ipcRenderer.invoke('demucs:cancel'),
    cacheSize: () => ipcRenderer.invoke('demucs:cacheSize'),
    clearCache: () => ipcRenderer.invoke('demucs:clearCache'),
    onProgress: (cb) => {
      const fn = (_e, payload) => cb(payload)
      ipcRenderer.on('demucs:progress', fn)
      return () => ipcRenderer.removeListener('demucs:progress', fn)
    },
  },
})
