const { contextBridge, ipcRenderer, webUtils } = require('electron')

const listen = (channel, cb) => {
  const fn = (_e, payload) => cb(payload)
  ipcRenderer.on(channel, fn)
  return () => ipcRenderer.removeListener(channel, fn)
}

contextBridge.exposeInMainWorld('linha', {
  isDesktop: true,
  openAudio: () => ipcRenderer.invoke('dialog:openAudio'),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || undefined
    } catch {
      return undefined
    }
  },
  readFile: (p) => ipcRenderer.invoke('fs:read', p),
  appInfo: () => ipcRenderer.invoke('app:info'),
  saveSession: (payload, opts) => ipcRenderer.invoke('session:save', payload, opts),
  settings: {
    load: () => ipcRenderer.invoke('settings:load'),
    reload: () => ipcRenderer.invoke('settings:reload'),
    saveKeymap: (keymap, sessionPath) => ipcRenderer.invoke('settings:saveKeymap', keymap, sessionPath),
    loadFor: (sessionPath) => ipcRenderer.invoke('settings:loadFor', sessionPath),
    saveFor: (sessionPath, payload) => ipcRenderer.invoke('settings:saveFor', sessionPath, payload),
    openFolder: () => ipcRenderer.invoke('settings:openFolder'),
  },
  scripts: {
    list: () => ipcRenderer.invoke('scripts:list'),
    read: (name) => ipcRenderer.invoke('scripts:read', name),
    openFolder: () => ipcRenderer.invoke('scripts:openFolder'),
    writeSample: () => ipcRenderer.invoke('scripts:writeSample'),
  },
  recovery: {
    save: (payload, opts) => ipcRenderer.invoke('recovery:save', payload, opts),
    check: () => ipcRenderer.invoke('recovery:check'),
    load: () => ipcRenderer.invoke('recovery:load'),
    clear: () => ipcRenderer.invoke('recovery:clear'),
  },
  openSession: (opts) => ipcRenderer.invoke('session:open', opts),

  audio: {
    stretch: (opts) => ipcRenderer.invoke('audio:stretch', opts),
    transform: (opts) => ipcRenderer.invoke('audio:transform', opts),
    encode: (opts) => ipcRenderer.invoke('audio:encode', opts),
    encoders: () => ipcRenderer.invoke('audio:encoders'),
    export: (opts) => ipcRenderer.invoke('audio:export', opts),
    exportStems: (opts) => ipcRenderer.invoke('audio:exportStems', opts),
  },

  sep: {
    check: () => ipcRenderer.invoke('sep:check'),
    models: () => ipcRenderer.invoke('sep:models'),
    run: (opts) => ipcRenderer.invoke('sep:run', opts),
    runBytes: (opts) => ipcRenderer.invoke('sep:runBytes', opts),
    cancel: () => ipcRenderer.invoke('sep:cancel'),
    install: (target) => ipcRenderer.invoke('sep:install', target),
    status: () => ipcRenderer.invoke('sep:status'),
    cacheSize: () => ipcRenderer.invoke('sep:cacheSize'),
    modelSize: () => ipcRenderer.invoke('sep:modelSize'),
    clearCache: () => ipcRenderer.invoke('sep:clearCache'),
    onProgress: (cb) => listen('sep:progress', cb),
  },

  // kept so older renderers keep working
  demucs: {
    check: () => ipcRenderer.invoke('demucs:check'),
    separate: (opts) => ipcRenderer.invoke('demucs:separate', opts),
    cancel: () => ipcRenderer.invoke('demucs:cancel'),
    cacheSize: () => ipcRenderer.invoke('demucs:cacheSize'),
    clearCache: () => ipcRenderer.invoke('demucs:clearCache'),
    onProgress: (cb) => listen('demucs:progress', cb),
  },
})
