const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const { spawn, execFile } = require('node:child_process')

const isDev = process.env.LINHA_DEV === '1'
let win = null
let demucsJob = null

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

/* -------------------------------------------------------------- demucs */

function pythonCandidates() {
  if (process.platform === 'win32') return ['python', 'py', 'python3']
  return ['python3', 'python']
}

function probe(cmd) {
  return new Promise((resolve) => {
    execFile(cmd, ['-c', 'import demucs, torch; print(demucs.__version__, torch.__version__)'], { timeout: 20000 },
      (err, stdout) => {
        if (err) return resolve({ ok: false })
        const [version, torch] = String(stdout).trim().split(/\s+/)
        resolve({ ok: true, version, torch })
      })
  })
}

ipcMain.handle('demucs:check', async () => {
  for (const cmd of pythonCandidates()) {
    const r = await probe(cmd)
    if (r.ok) return { available: true, python: cmd, ...r }
  }
  return { available: false }
})

ipcMain.handle('demucs:cancel', async () => {
  if (demucsJob) {
    demucsJob.kill('SIGTERM')
    demucsJob = null
    return true
  }
  return false
})

ipcMain.handle('demucs:separate', async (_e, { filePath, model = 'htdemucs' }) => {
  const check = await new Promise(async (resolve) => {
    for (const cmd of pythonCandidates()) {
      const r = await probe(cmd)
      if (r.ok) return resolve({ ...r, cmd })
    }
    resolve({ ok: false })
  })

  if (!check.ok) {
    return {
      ok: false,
      error:
        'Demucs não encontrado. Instale com "pip install demucs" e tente de novo — ou importe os stems separados.',
    }
  }

  const outDir = await fs.mkdtemp(path.join(app.getPath('temp'), 'linha-'))
  const args = ['-m', 'demucs', '--out', outDir, '-n', model, filePath]

  return new Promise((resolve) => {
    const child = spawn(check.cmd, args, { windowsHide: true })
    demucsJob = child
    let stderr = ''
    let lastPct = 0

    const send = (payload) => {
      if (win && !win.isDestroyed()) win.webContents.send('demucs:progress', payload)
    }

    const onChunk = (buf) => {
      const text = buf.toString()
      stderr = (stderr + text).slice(-8000)
      const matches = text.match(/(\d{1,3})%/g)
      if (matches) {
        const pct = Math.max(...matches.map((m) => parseInt(m, 10)))
        if (pct !== lastPct) {
          lastPct = pct
          send({ phase: 'separating', percent: Math.min(99, pct) })
        }
      }
    }

    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)

    child.on('error', (err) => {
      demucsJob = null
      resolve({ ok: false, error: `Falha ao executar Python: ${err.message}` })
    })

    child.on('close', async (code) => {
      demucsJob = null
      if (code !== 0) {
        return resolve({
          ok: false,
          error: `Demucs saiu com código ${code}.\n${stderr.split('\n').slice(-6).join('\n')}`,
        })
      }
      try {
        send({ phase: 'loading', percent: 100 })
        const base = path.basename(filePath, path.extname(filePath))
        const dir = path.join(outDir, model, base)
        const files = await fs.readdir(dir)
        const stems = []
        for (const f of files) {
          if (!/\.(wav|flac|mp3)$/i.test(f)) continue
          const p = path.join(dir, f)
          const buf = await fs.readFile(p)
          stems.push({
            stem: path.basename(f, path.extname(f)),
            name: f,
            path: p,
            data: new Uint8Array(buf),
          })
        }
        if (!stems.length) return resolve({ ok: false, error: 'Demucs não produziu arquivos.' })
        resolve({ ok: true, stems })
      } catch (err) {
        resolve({ ok: false, error: String(err.message || err) })
      }
    })
  })
})
