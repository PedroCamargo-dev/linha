const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const fsSync = require('node:fs')
const crypto = require('node:crypto')
const separator = require('./separator.cjs')

const isDev = process.env.LINHA_DEV === '1'
let win = null

// Opt-in CDP for development/testing only; a shipped build never opens a port.
if (isDev && process.env.LINHA_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.LINHA_DEBUG_PORT)
}
separator.init(app, (payload) => {
  if (win && !win.isDestroyed()) win.webContents.send('sep:progress', payload)
})

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#0e1211',
    title: 'Linha',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })

  if (isDev) {
    win.loadURL('http://localhost:5173')
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/* ---------------------------------------------------------------- files */

const AUDIO_EXT = ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aiff', 'aif', 'opus', 'webm']

ipcMain.handle('dialog:openAudio', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Abrir áudio',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Áudio', extensions: AUDIO_EXT }],
  })
  if (res.canceled) return []
  const out = []
  for (const p of res.filePaths) {
    try {
      const buf = await fs.readFile(p)
      out.push({ name: path.basename(p), path: p, size: buf.byteLength, data: new Uint8Array(buf) })
    } catch (err) {
      out.push({ name: path.basename(p), path: p, error: String(err && err.message) })
    }
  }
  return out
})

ipcMain.handle('fs:read', async (_e, filePath) => {
  const buf = await fs.readFile(filePath)
  return { name: path.basename(filePath), path: filePath, size: buf.byteLength, data: new Uint8Array(buf) }
})

ipcMain.handle('app:info', async () => ({
  platform: process.platform,
  version: app.getVersion(),
  electron: process.versions.electron,
  userData: app.getPath('userData'),
}))

/* ------------------------------------------------------------- project */

ipcMain.handle('project:save', async (_e, payload) => {
  const res = await dialog.showSaveDialog(win, {
    title: 'Salvar sessão',
    defaultPath: 'sessao.linha.json',
    filters: [{ name: 'Sessão Linha', extensions: ['json'] }],
  })
  if (res.canceled || !res.filePath) return null
  await fs.writeFile(res.filePath, JSON.stringify(payload, null, 2), 'utf8')
  return res.filePath
})

ipcMain.handle('project:open', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Abrir sessão',
    properties: ['openFile'],
    filters: [{ name: 'Sessão Linha', extensions: ['json'] }],
  })
  if (res.canceled || !res.filePaths[0]) return null
  const raw = await fs.readFile(res.filePaths[0], 'utf8')
  return JSON.parse(raw)
})

/* ---------------------------------------------------------- separation */

ipcMain.handle('sep:check', () => separator.check())

ipcMain.handle('sep:models', () => ({
  modelDir: path.join(app.getPath('userData'), 'models'),
}))

ipcMain.handle('sep:run', (_e, { filePath, model }) =>
  separator.runModel({ inputPath: filePath, model }),
)

ipcMain.handle('sep:runBytes', (_e, { data, name, model }) =>
  separator.runBytes({ data, name, model }),
)

ipcMain.handle('sep:cancel', () => separator.cancel())
ipcMain.handle('sep:cacheSize', () => separator.cacheSize())
ipcMain.handle('sep:modelSize', () => separator.modelSize())
ipcMain.handle('sep:clearCache', () => separator.clearCache())

/* backwards compatible names, used by older builds */

ipcMain.handle('demucs:check', async () => {
  const r = await separator.check()
  return r.demucs
    ? { available: true, python: r.demucs.python, version: r.demucs.version, torch: r.demucs.torch }
    : { available: false }
})

ipcMain.handle('demucs:separate', (_e, { filePath, model = 'htdemucs' }) =>
  separator.runModel({ inputPath: filePath, model: `demucs:${model}` }),
)

ipcMain.handle('demucs:cancel', () => separator.cancel())
ipcMain.handle('demucs:cacheSize', () => separator.cacheSize())
ipcMain.handle('demucs:clearCache', () => separator.clearCache())
