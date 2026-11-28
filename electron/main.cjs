const { app, BrowserWindow, ipcMain, dialog, shell, session } = require('electron')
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
    punch: payload.punch || { enabled: false, in: 0, out: 4 },
    groups: payload.groups || [],
    markers: payload.markers || [],
    tempoMap: payload.tempoMap || [],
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
      sends: t.sends || [],
      comp: t.comp || [],
      automation: t.automation || [],
      instrument: t.instrument || null,
      compressor: t.compressor || null,
      channels: t.channels || 2,
      pans: t.pans || [],
      clips: (t.clips || []).map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind || 'audio',
        notes: c.kind === 'midi' ? c.notes || [] : undefined,
        cc: c.kind === 'midi' ? c.cc || [] : undefined,
        start: c.start,
        offset: c.offset,
        duration: c.duration,
        take: c.take,
        pitch: c.pitch || 0,
        stretch: c.stretch || 1,
        fadeIn: c.fadeIn || 0,
        fadeOut: c.fadeOut || 0,
        channel: c.channel || 0,
        file: c.buffer ? `./${base}.audio/${written.get(c.buffer) || ''}` : null,
      })),
    })),
  }

  // atomic: tmp -> fsync -> rename, with the previous file kept as .bak
  const tmp = `${res.filePath}.tmp`
  const handle = await fs.open(tmp, 'w')
  try {
    await handle.writeFile(JSON.stringify(session, null, 2), 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await fs.copyFile(res.filePath, `${res.filePath}.bak`)
  } catch {
    /* first save: nothing to back up */
  }
  await fs.rename(tmp, res.filePath)
  await clearRecovery()
  return { path: res.filePath, files: written.size }
})

/* -------------------------------------------------------------- settings */

const DEFAULT_KEYMAP = {
  play: 'space',
  record: 'r',
  loop: 'l',
  metronome: 'k',
  newTrack: 't',
  split: 's',
  duplicate: 'd',
  marker: 'm',
  punch: 'p',
  punchIn: '[',
  punchOut: ']',
  comp: 'c',
  tempo: 'y',
  midi: 'n',
  close: 'escape',
  save: 'ctrl+s',
  open: 'ctrl+o',
  undo: 'ctrl+z',
  redo: 'ctrl+shift+z',
  remove: 'delete',
  zoomIn: '=',
  zoomOut: '-',
  goStart: 'home',
}

const DEFAULT_THEME = {
  board: '#1b241e',
  'board-2': '#212c24',
  chalk: '#e8e5d9',
  'chalk-2': '#b9c2b6',
  'chalk-3': '#8b968b',
  c1: '#dd6f55',
  c2: '#d9b44a',
  c3: '#7fa06a',
  c4: '#6f96b5',
  c5: '#b48fb0',
}

function settingsDir() {
  return path.join(app.getPath('userData'), 'settings')
}

async function readOrCreate(file, fallback) {
  const dir = settingsDir()
  await fs.mkdir(dir, { recursive: true })
  const target = path.join(dir, file)
  try {
    const raw = await fs.readFile(target, 'utf8')
    return JSON.parse(raw)
  } catch {
    await fs.writeFile(target, JSON.stringify(fallback, null, 2), 'utf8')
    return fallback
  }
}

function profileDirFor(sessionPath) {
  const base = path.basename(sessionPath).replace(/\.linha$/i, '')
  return path.join(path.dirname(sessionPath), `${base}.profile`)
}

async function readJsonOr(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

ipcMain.handle('settings:load', async () => {
  const keymap = await readOrCreate('keymap.json', DEFAULT_KEYMAP)
  const theme = await readOrCreate('theme.json', DEFAULT_THEME)
  return { keymap: { ...DEFAULT_KEYMAP, ...keymap }, theme, scope: 'global' }
})

/**
 * Settings for one session: a `<name>.profile/` folder beside the .linha file.
 * A project profile wins over the user's global settings, so a song can bring
 * its own shortcuts and palette.
 */
ipcMain.handle('settings:loadFor', async (_e, sessionPath) => {
  const globalKeymap = { ...DEFAULT_KEYMAP, ...(await readOrCreate('keymap.json', DEFAULT_KEYMAP)) }
  const globalTheme = await readOrCreate('theme.json', DEFAULT_THEME)
  if (!sessionPath) return { keymap: globalKeymap, theme: globalTheme, scope: 'global' }
  try {
    const dir = profileDirFor(sessionPath)
    const keymap = await readJsonOr(path.join(dir, 'keymap.json'), null)
    const theme = await readJsonOr(path.join(dir, 'theme.json'), null)
    if (!keymap && !theme) return { keymap: globalKeymap, theme: globalTheme, scope: 'global' }
    return {
      keymap: { ...globalKeymap, ...(keymap || {}) },
      theme: theme ? { ...globalTheme, ...theme } : globalTheme,
      scope: 'project',
      dir,
    }
  } catch {
    return { keymap: globalKeymap, theme: globalTheme, scope: 'global' }
  }
})

ipcMain.handle('settings:saveFor', async (_e, sessionPath, payload) => {
  if (!sessionPath) return { ok: false, error: 'salve a sessão antes de ter um perfil' }
  const dir = profileDirFor(sessionPath)
  if (payload.keymap) await writeJson(path.join(dir, 'keymap.json'), payload.keymap)
  if (payload.theme) await writeJson(path.join(dir, 'theme.json'), payload.theme)
  return { ok: true, dir }
})

ipcMain.handle('settings:openFolder', async () => {
  const dir = settingsDir()
  await fs.mkdir(dir, { recursive: true })
  shell.openPath(dir)
  return dir
})

ipcMain.handle('settings:saveKeymap', async (_e, keymap, sessionPath) => {
  if (sessionPath) {
    await writeJson(path.join(profileDirFor(sessionPath), 'keymap.json'), keymap)
    return keymap
  }
  const dir = settingsDir()
  await fs.mkdir(dir, { recursive: true })
  const target = path.join(dir, 'keymap.json')
  const clean = {}
  for (const [action, value] of Object.entries(keymap || {})) {
    if (typeof value === 'string' && value.trim()) clean[action] = value.trim()
  }
  const tmp = `${target}.tmp`
  await fs.writeFile(tmp, JSON.stringify(clean, null, 2), 'utf8')
  await fs.rename(tmp, target)
  return clean
})

ipcMain.handle('settings:reload', async () => {
  const keymap = await readOrCreate('keymap.json', DEFAULT_KEYMAP)
  const theme = await readOrCreate('theme.json', DEFAULT_THEME)
  return { keymap: { ...DEFAULT_KEYMAP, ...keymap }, theme }
})

/* --------------------------------------------------------------- scripts */

function scriptsDir() {
  return path.join(app.getPath('userData'), 'scripts')
}

ipcMain.handle('scripts:list', async () => {
  const dir = scriptsDir()
  await fs.mkdir(dir, { recursive: true })
  try {
    const names = await fs.readdir(dir)
    return names.filter((f) => f.endsWith('.js')).sort()
  } catch {
    return []
  }
})

ipcMain.handle('scripts:read', async (_e, name) => {
  const safe = path.basename(String(name))
  return fs.readFile(path.join(scriptsDir(), safe), 'utf8')
})

ipcMain.handle('scripts:openFolder', async () => {
  const dir = scriptsDir()
  await fs.mkdir(dir, { recursive: true })
  shell.openPath(dir)
  return dir
})

ipcMain.handle('scripts:writeSample', async () => {
  const dir = scriptsDir()
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, 'exemplo.js')
  try {
    await fs.access(file)
    return { created: false }
  } catch {
    /* create it */
  }
  await fs.writeFile(
    file,
    `// Um script do Linha roda em JS com acesso à sessão.
// Ctrl+Enter não existe: escolha o script no painel e clique em Rodar.
const t = linha.tracks()
linha.log(t.length + ' canais na sessão')
for (const track of t) {
  if (/bateria/i.test(track.name)) linha.setGain(track.id, 0.7)
}
linha.addMarker('marcado pelo script')
`,
    'utf8',
  )
  return { created: true }
})

/* -------------------------------------------------------------- recovery
 *
 * Autosave never touches the user's file: it writes a hidden copy under
 * userData. If the app dies, the next start offers it back.
 */

function recoveryDir() {
  return path.join(app.getPath('userData'), 'recovery')
}

async function clearRecovery() {
  await fs.rm(recoveryDir(), { recursive: true, force: true })
}

async function writeSessionFiles(dir, audioDir, session, audio) {
  await fs.mkdir(audioDir, { recursive: true })
  const map = new Map()
  let count = 0
  for (const item of audio || []) {
    if (map.has(item.key)) continue
    const hash = crypto.createHash('sha1').update(Buffer.from(item.bytes)).digest('hex').slice(0, 16)
    const file = `${hash}.wav`
    const target = path.join(audioDir, file)
    try {
      await fs.access(target)
    } catch {
      await fs.writeFile(target, Buffer.from(item.bytes))
      count += 1
    }
    map.set(item.key, file)
  }
  const doc = {
    ...session,
    tracks: (session.tracks || []).map((t) => ({
      ...t,
      clips: (t.clips || []).map((c) => ({
        ...c,
        file: c.buffer ? `./${path.basename(audioDir)}/${map.get(c.buffer) || ''}` : null,
      })),
    })),
  }
  await fs.writeFile(path.join(dir, 'session.json'), JSON.stringify(doc, null, 2), 'utf8')
  return count
}

/**
 * Never duplicate audio. If the session already lives on disk, the recovery
 * copy is just a pointer to that same file; only an unsaved session gets its
 * own audio, and then files are content-addressed so they are written once.
 */
ipcMain.handle('recovery:save', async (_e, payload, opts = {}) => {
  const dir = recoveryDir()
  try {
    await fs.mkdir(dir, { recursive: true })

    if (opts.sourcePath) {
      const raw = await fs.readFile(opts.sourcePath, 'utf8')
      const doc = JSON.parse(raw)
      const base = path.dirname(opts.sourcePath)
      // absolute paths: the recovery file lives elsewhere, and this keeps the
      // audio where it already is instead of copying it
      doc.tracks = (doc.tracks || []).map((t) => ({
        ...t,
        clips: (t.clips || []).map((c) => ({
          ...c,
          file: c.file ? path.resolve(base, c.file) : null,
        })),
      }))
      doc.recoveredFrom = opts.sourcePath
      await fs.writeFile(path.join(dir, 'session.json'), JSON.stringify(doc), 'utf8')
      return { ok: true, at: Date.now(), mode: 'reference' }
    }

    // unsaved session: keep the audio, but never rewrite what is already there
    const written = await writeSessionFiles(dir, path.join(dir, 'audio'), payload, payload.audio)
    return { ok: true, at: Date.now(), mode: 'copy', files: written }
  } catch (err) {
    return { ok: false, error: String(err.message) }
  }
})

ipcMain.handle('recovery:check', async () => {
  try {
    const raw = await fs.readFile(path.join(recoveryDir(), 'session.json'), 'utf8')
    const session = JSON.parse(raw)
    const stat = await fs.stat(path.join(recoveryDir(), 'session.json'))
    return {
      name: session.name,
      tracks: (session.tracks || []).length,
      savedAt: stat.mtimeMs,
    }
  } catch {
    return null
  }
})

ipcMain.handle('recovery:load', async () => {
  const dir = recoveryDir()
  const raw = await fs.readFile(path.join(dir, 'session.json'), 'utf8')
  const session = JSON.parse(raw)
  const base = session.baseDir || dir
  const seen = new Map()
  for (const t of session.tracks || []) {
    for (const c of t.clips || []) {
      if (!c.file || seen.has(c.file)) continue
      const abs = path.resolve(base, c.file)
      try {
        const buf = await fs.readFile(abs)
        seen.set(c.file, { rel: c.file, path: abs, data: new Uint8Array(buf) })
      } catch {
        seen.set(c.file, { rel: c.file, path: abs, missing: true })
      }
    }
  }
  return { path: path.join(dir, 'session.json'), dir, session, files: [...seen.values()] }
})

ipcMain.handle('recovery:clear', () => clearRecovery().then(() => ({ ok: true })))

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
ipcMain.handle('audio:transform', (_e, payload) => audiofx.transform(payload))
ipcMain.handle('audio:encode', (_e, payload) => audiofx.encode(payload))
ipcMain.handle('audio:encoders', () => audiofx.encoders())

/* Web MIDI asks for the "midi" permission; a DAW should grant it and let the
   controller connect without a prompt nobody can answer. */
app.whenReady().then(() => {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'midi' || permission === 'midiSysex' || permission === 'media')
  })
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'midi' || permission === 'midiSysex')
})

ipcMain.handle('audio:export', async (_e, { bytes, name, path: target, ext = 'wav' }) => {
  let filePath = target || null
  if (!filePath) {
    const res = await dialog.showSaveDialog(win, {
      title: 'Exportar mixagem',
      defaultPath: path.join(app.getPath('music'), `${name || 'mixagem'}.${ext}`),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    })
    if (res.canceled || !res.filePath) return null
    filePath = res.filePath
  }
  await fs.writeFile(filePath, Buffer.from(bytes))
  return { path: filePath, size: bytes.byteLength }
})

ipcMain.handle('audio:exportStems', async (_e, { files, name, dir: target, ext = 'wav' }) => {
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
    const suffix = ['wav', 'flac', 'mp3', 'ogg'].includes(ext) ? ext : 'wav'
    await fs.writeFile(path.join(folder, `${safe}.${suffix}`), Buffer.from(f.bytes))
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
