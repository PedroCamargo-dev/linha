/**
 * Separation engine: one place that knows how to run a model, whether it is a
 * Demucs model or an audio-separator/UVR model, and how to cache the result.
 *
 * Model ids are namespaced:
 *   demucs:htdemucs_6s
 *   as:MDX23C-DrumSep-aufr33-jarredou.ckpt
 */
const path = require('node:path')
const fs = require('node:fs/promises')
const fsSync = require('node:fs')
const crypto = require('node:crypto')
const { spawn, execFile } = require('node:child_process')

let app = null
let emit = () => {}
let running = null
let cancelRequested = false
let enginesCache = null
let enginesAt = 0

function init(electronApp, emitter) {
  app = electronApp
  emit = emitter || (() => {})
}

function pythonCandidates() {
  if (process.env.LINHA_PYTHON) return [process.env.LINHA_PYTHON]
  // a bundled sidecar wins: no Python needed on the machine
  const bundled = process.resourcesPath
    ? path.join(process.resourcesPath, 'linha-sep', process.platform === 'win32' ? 'linha-sep.exe' : 'linha-sep')
    : null
  if (bundled && fsSync.existsSync(bundled)) return [bundled]
  if (process.platform === 'win32') return ['python', 'py', 'python3', 'python3.13', 'python3.12']
  return ['python3', 'python', 'python3.13', 'python3.12', 'python3.11', 'python3.10']
}

function probe(cmd, code) {
  return new Promise((resolve) => {
    execFile(cmd, ['-c', code], { timeout: 25000 }, (err, stdout) => {
      if (err) return resolve({ ok: false })
      resolve({ ok: true, out: String(stdout).trim() })
    })
  })
}

async function check({ fresh = false } = {}) {
  if (!fresh && enginesCache && Date.now() - enginesAt < 30000) return enginesCache
  const result = { demucs: null, audioSeparator: null, ffmpeg: true }

  // 1) a python that can actually run demucs (i.e. has torch)
  for (const cmd of pythonCandidates()) {
    const r = await probe(cmd, 'import demucs, torch; print(demucs.__version__, torch.__version__)')
    if (r.ok) {
      const [version, torch] = r.out.split(/\s+/)
      result.demucs = { python: cmd, version, torch }
      break
    }
  }

  // 2) audio-separator: same interpreter first, because separating needs torch
  const order = result.demucs ? [result.demucs.python, ...pythonCandidates()] : pythonCandidates()
  const seen = new Set()
  for (const cmd of order) {
    if (seen.has(cmd)) continue
    seen.add(cmd)
    const r = await probe(
      cmd,
      "import audio_separator, torch, importlib.metadata as m; print(m.version('audio-separator'))",
    )
    if (r.ok) {
      result.audioSeparator = { python: cmd, version: r.out }
      break
    }
  }
  enginesCache = result
  enginesAt = Date.now()
  return result
}

/* ------------------------------------------------------------------ cache */

function cacheRoot() {
  return path.join(app.getPath('userData'), 'cache')
}

function modelRoot() {
  return path.join(app.getPath('userData'), 'models')
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    const stream = fsSync.createReadStream(filePath)
    stream.on('data', (c) => h.update(c))
    stream.on('end', () => resolve(h.digest('hex')))
    stream.on('error', reject)
  })
}

function hashBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

async function readStemDir(dir) {
  let files
  try {
    files = await fs.readdir(dir)
  } catch {
    return []
  }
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
  return stems.sort((a, b) => a.stem.localeCompare(b.stem))
}

async function dirSize(dir) {
  let total = 0
  let entries = []
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) total += await dirSize(p)
    else {
      try {
        total += (await fs.stat(p)).size
      } catch {
        /* raced */
      }
    }
  }
  return total
}

/* ------------------------------------------------------------------- run */

function parsePercent(text, last) {
  const matches = String(text).match(/(\d{1,3})%/g)
  if (!matches) return last
  const pct = Math.max(...matches.map((m) => parseInt(m, 10)))
  return Number.isFinite(pct) ? Math.min(99, pct) : last
}

function spawnWithProgress(cmd, args, opts) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true, ...opts })
    running = child
    // a cancel pressed while we were still probing must not be lost
    if (cancelRequested) {
      try {
        child.kill('SIGTERM')
      } catch {
        /* already gone */
      }
    }
    let stderr = ''
    let stdout = ''
    let last = 0

    const onOut = (buf) => {
      const text = buf.toString()
      stdout += text
      const pct = parsePercent(text, last)
      if (pct !== last) {
        last = pct
        emit({ phase: 'separating', percent: pct })
      }
    }
    const onErr = (buf) => {
      const text = buf.toString()
      stderr = (stderr + text).slice(-12000)
      const pct = parsePercent(text, last)
      if (pct !== last) {
        last = pct
        emit({ phase: 'separating', percent: pct })
      }
    }

    child.stdout.on('data', onOut)
    child.stderr.on('data', onErr)
    child.on('error', (err) => {
      running = null
      resolve({ code: -1, stdout, stderr: stderr + String(err.message) })
    })
    child.on('close', (code) => {
      running = null
      resolve({ code, stdout, stderr })
    })
  })
}

async function runDemucs(inputPath, modelName, python) {
  const outDir = await fs.mkdtemp(path.join(app.getPath('temp'), 'linha-demucs-'))
  const res = await spawnWithProgress(python, [
    '-m',
    'demucs',
    '--out',
    outDir,
    '-n',
    modelName,
    inputPath,
  ])
  if (res.code !== 0) {
    return { ok: false, error: `Demucs saiu com código ${res.code}.\n${res.stderr.split('\n').slice(-6).join('\n')}` }
  }
  const base = path.basename(inputPath, path.extname(inputPath))
  return { ok: true, dir: path.join(outDir, modelName, base) }
}

async function runAudioSeparator(inputPath, modelFile, python, outDir) {
  const runner = path.join(__dirname, 'separator', 'runner.py')
  const payload = JSON.stringify({
    input: inputPath,
    model: modelFile,
    out: outDir,
    modelDir: modelRoot(),
  })
  const res = await spawnWithProgress(python, [runner, payload])

  const line = res.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{'))
    .pop()

  let parsed = null
  try {
    parsed = line ? JSON.parse(line) : null
  } catch {
    parsed = null
  }
  if (parsed && parsed.type === 'error') {
    return { ok: false, error: parsed.message + (parsed.trace ? `\n${parsed.trace}` : '') }
  }
  if (res.code !== 0 || !parsed || parsed.type !== 'files') {
    return {
      ok: false,
      error: `Separador falhou (código ${res.code}).\n${res.stderr.split('\n').slice(-6).join('\n')}`,
    }
  }
  return { ok: true, dir: outDir }
}

/**
 * Run one model on one file. Cache key is content hash + model id, so the same
 * song and the same model never run twice.
 */
async function runModel({ inputPath, model, hash }) {
  cancelRequested = false
  const engines = await check()
  const [backend, ...rest] = String(model).split(':')
  const name = rest.join(':')
  if (!name) return { ok: false, error: `modelo inválido: ${model}` }

  const key = hash || (await hashFile(inputPath))
  const dest = path.join(cacheRoot(), key, model.replace(/[^a-z0-9._-]/gi, '_'))
  const hit = await readStemDir(dest)
  if (hit.length) {
    emit({ phase: 'cached', percent: 100 })
    return { ok: true, cached: true, stems: hit }
  }

  emit({ phase: 'starting', percent: 0 })
  const tmpOut = await fs.mkdtemp(path.join(app.getPath('temp'), 'linha-sep-'))

  let result
  if (backend === 'demucs') {
    if (!engines.demucs) {
      return {
        ok: false,
        error: 'Demucs não encontrado. Instale com "pip install demucs" — ou importe stems prontos.',
      }
    }
    result = await runDemucs(inputPath, name, engines.demucs.python)
  } else if (backend === 'as') {
    if (!engines.audioSeparator) {
      return {
        ok: false,
        error:
          'audio-separator não encontrado. Instale com "pip install audio-separator" (precisa de python3.x-devel em algumas máquinas).',
      }
    }
    result = await runAudioSeparator(inputPath, name, engines.audioSeparator.python, tmpOut)
  } else {
    return { ok: false, error: `backend desconhecido: ${backend}` }
  }

  if (!result.ok) return result

  const stems = await readStemDir(result.dir)
  if (!stems.length) return { ok: false, error: 'Nenhum arquivo foi produzido.' }

  try {
    await fs.mkdir(dest, { recursive: true })
    for (const s of stems) await fs.writeFile(path.join(dest, s.name), Buffer.from(s.data))
  } catch {
    /* cache write is best effort */
  }

  fs.rm(result.dir, { recursive: true, force: true }).catch(() => {})
  if (result.dir !== tmpOut) fs.rm(tmpOut, { recursive: true, force: true }).catch(() => {})

  emit({ phase: 'done', percent: 100 })
  return { ok: true, cached: false, stems }
}

/** Same, but the input is bytes already in the renderer (a stem being re-split). */
async function runBytes({ data, name, model }) {
  const tmp = path.join(app.getPath('temp'), `linha-input-${Date.now()}-${name || 'stem.wav'}`)
  await fs.writeFile(tmp, Buffer.from(data))
  try {
    return await runModel({ inputPath: tmp, model, hash: hashBuffer(Buffer.from(data)) })
  } finally {
    fs.rm(tmp, { force: true }).catch(() => {})
  }
}

/**
 * Install a separation engine with pip, streaming the output line by line so
 * the app can show something during a download that can take minutes.
 */
async function install(target) {
  cancelRequested = false
  const pkgs =
    target === 'audio'
      ? ['audio-separator', 'onnx', 'onnx2torch']
      : ['demucs', 'numpy']
  const engines = await check()
  const python = engines.demucs?.python || engines.audioSeparator?.python || pythonCandidates()[0]

  return new Promise((resolve) => {
    const child = spawn(python, ['-m', 'pip', 'install', '--user', '--no-input', ...pkgs], {
      windowsHide: true,
    })
    running = child
    let log = ''
    const onLine = (buf) => {
      const text = buf.toString()
      log = (log + text).slice(-6000)
      const lines = text.split(/\r?\n/).filter(Boolean)
      const last = lines[lines.length - 1] || ''
      const pct = parsePercent(text, 0)
      emit({ phase: 'install', percent: pct, message: last.slice(0, 120) })
    }
    child.stdout.on('data', onLine)
    child.stderr.on('data', onLine)
    child.on('error', (err) => {
      running = null
      resolve({ ok: false, error: String(err.message), log })
    })
    child.on('close', (code) => {
      running = null
      resolve({
        ok: code === 0,
        error: code === 0 ? undefined : `pip saiu com código ${code}`,
        log: log.split(/\r?\n/).slice(-8).join('\n'),
      })
    })
  })
}

function cancel() {
  cancelRequested = true
  if (running) {
    running.kill('SIGTERM')
    running = null
    return true
  }
  return false
}

module.exports = {
  init,
  check,
  runModel,
  runBytes,
  cancel,
  status: () => ({ running: !!running, cancelRequested }),
  install,
  cacheSize: () => dirSize(cacheRoot()),
  clearCache: () => fs.rm(cacheRoot(), { recursive: true, force: true }).then(() => ({ ok: true })),
  modelSize: () => dirSize(modelRoot()),
}
