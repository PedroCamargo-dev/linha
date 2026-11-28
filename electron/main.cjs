const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const fsSync = require('node:fs')
const crypto = require('node:crypto')
const separator = require('./separator.cjs')
const audiofx = require('./audiofx.cjs')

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

/* ------------------------------------------------------------- session
 *
 * A session is a .linha file plus a sibling folder with the audio it needs.
 * Identical buffers are written once and referenced by content hash, so a
 * duplicated channel does not double the project size.
 */

ipcMain.handle('session:save', async (_e, payload, opts = {}) => {
  let filePath = opts.path || null
  if (!filePath) {
    const res = await dialog.showSaveDialog(win, {
      title: 'Salvar sessão',
      defaultPath: path.join(app.getPath('documents'), `${payload.name || 'Sessão'}.linha`),
      filters: [{ name: 'Sessão Linha', extensions: ['linha'] }],
    })
    if (res.canceled || !res.filePath) return null
    filePath = res.filePath
  }
  const res = { filePath }

  const dir = path.dirname(res.filePath)
  const base = path.basename(res.filePath, '.linha')
  const audioDir = path.join(dir, `${base}.audio`)
  await fs.mkdir(audioDir, { recursive: true })

  const written = new Map()
  for (const item of payload.audio || []) {
    if (written.has(item.key)) continue
    const hash = crypto.createHash('sha1').update(Buffer.from(item.bytes)).digest('hex').slice(0, 16)
    const file = `${hash}.wav`
    await fs.writeFile(path.join(audioDir, file), Buffer.from(item.bytes))
    written.set(item.key, file)
  }

  const session = {
    schema: 1,
    name: payload.name,
    bpm: payload.bpm,
    beatsPerBar: payload.beatsPerBar,
    loop: payload.loop,
    groups: payload.groups || [],
    markers: payload.markers || [],
    savedAt: new Date().toISOString(),
    inputOffset: payload.inputOffset,
    tracks: (payload.tracks || []).map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      volume: t.volume,
      pan: t.pan,
      mute: t.mute,
      solo: t.solo,
      kind: t.kind,
      source: t.source,
      stem: t.stem,
      group: t.group,
      inputId: t.inputId,
      clips: (t.clips || []).map((c) => ({
        id: c.id,
        name: c.name,
        start: c.start,
        offset: c.offset,
        duration: c.duration,
        take: c.take,
        file: c.buffer ? `./${base}.audio/${written.get(c.buffer) || ''}` : null,
      })),
    })),
  }

  await fs.writeFile(res.filePath, JSON.stringify(session, null, 2), 'utf8')
  return { path: res.filePath, files: written.size }
})

ipcMain.handle('session:open', async (_e, opts = {}) => {
  let filePath = opts.path || null
  if (!filePath) {
    const res = await dialog.showOpenDialog(win, {
      title: 'Abrir sessão',
      properties: ['openFile'],
      filters: [{ name: 'Sessão Linha', extensions: ['linha', 'json'] }],
    })
    if (res.canceled || !res.filePaths[0]) return null
    filePath = res.filePaths[0]
  }
  const session = JSON.parse(await fs.readFile(filePath, 'utf8'))
  const dir = path.dirname(filePath)

  const seen = new Map()
  for (const t of session.tracks || []) {
    for (const c of t.clips || []) {
      if (!c.file || seen.has(c.file)) continue
      const abs = path.resolve(dir, c.file)
      try {
        const buf = await fs.readFile(abs)
        seen.set(c.file, { rel: c.file, path: abs, data: new Uint8Array(buf) })
      } catch {
        seen.set(c.file, { rel: c.file, path: abs, missing: true })
      }
    }
  }

  return { path: filePath, dir, session, files: [...seen.values()] }
})

/* ------------------------------------------------------------ audio fx */

ipcMain.handle('audio:stretch', (_e, payload) => audiofx.stretch(payload))

ipcMain.handle('audio:export', async (_e, { bytes, name, path: target }) => {
  let filePath = target || null
  if (!filePath) {
    const res = await dialog.showSaveDialog(win, {
      title: 'Exportar mixagem',
      defaultPath: path.join(app.getPath('music'), `${name || 'mixagem'}.wav`),
      filters: [{ name: 'WAV', extensions: ['wav'] }],
    })
    if (res.canceled || !res.filePath) return null
    filePath = res.filePath
  }
  await fs.writeFile(filePath, Buffer.from(bytes))
  return { path: filePath, size: bytes.byteLength }
})

ipcMain.handle('audio:exportStems', async (_e, { files, name, dir: target }) => {
  let dir = target || null
  if (!dir) {
    const res = await dialog.showOpenDialog(win, {
      title: 'Escolher pasta para os stems',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (res.canceled || !res.filePaths[0]) return null
    dir = res.filePaths[0]
  }
  const folder = path.join(dir, (name || 'stems').replace(/[\\/:*?"<>|]/g, '-'))
  await fs.mkdir(folder, { recursive: true })
  let count = 0
  for (const f of files) {
    const safe = String(f.name).replace(/[\\/:*?"<>|]/g, '-')
    await fs.writeFile(path.join(folder, `${safe}.wav`), Buffer.from(f.bytes))
    count += 1
  }
  return { path: folder, files: count }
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
ipcMain.handle('sep:install', (_e, target) => separator.install(target))
ipcMain.handle('sep:status', () => separator.status())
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
