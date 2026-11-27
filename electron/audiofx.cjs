/**
 * Pitch-preserving time stretch through ffmpeg's atempo. Rendering beats
 * running a phase vocoder in the browser: it is exact, fast, and the artifact
 * profile is the one everyone already knows from practice tools.
 */
const { app } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')

function cacheDir() {
  return path.join(app.getPath('userData'), 'stretch')
}

function atempoChain(factor) {
  // ffmpeg accepts 0.5..100 per filter; chain for anything slower
  const parts = []
  let f = factor
  while (f < 0.5) {
    parts.push('atempo=0.5')
    f /= 0.5
  }
  parts.push(`atempo=${f.toFixed(4)}`)
  return parts.join(',')
}

function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (b) => {
      stderr = (stderr + b.toString()).slice(-8000)
    })
    child.on('error', (err) => resolve({ code: -1, stderr: String(err.message) }))
    child.on('close', (code) => resolve({ code, stderr }))
  })
}

async function stretch({ data, factor }) {
  const f = Math.max(0.25, Math.min(1, Number(factor) || 1))
  if (f === 1) return { ok: true, bytes: data, factor: 1, cached: true }

  const hash = crypto
    .createHash('sha1')
    .update(Buffer.from(data))
    .update(`@${f}`)
    .digest('hex')
    .slice(0, 20)
  const dir = cacheDir()
  const out = path.join(dir, `${hash}.wav`)
  await fs.mkdir(dir, { recursive: true })

  try {
    const cached = await fs.readFile(out)
    if (cached.length > 44) return { ok: true, bytes: new Uint8Array(cached), factor: f, cached: true }
  } catch {
    /* not cached yet */
  }

  const tmpIn = path.join(dir, `${hash}.in`)
  await fs.writeFile(tmpIn, Buffer.from(data))
  const res = await run('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    tmpIn,
    '-filter:a',
    atempoChain(f),
    '-c:a',
    'pcm_s16le',
    out,
  ])
  fs.rm(tmpIn, { force: true }).catch(() => {})

  if (res.code !== 0) {
    return { ok: false, error: `ffmpeg falhou: ${res.stderr.split('\n').slice(-3).join(' ')}` }
  }
  const bytes = await fs.readFile(out)
  return { ok: true, bytes: new Uint8Array(bytes), factor: f, cached: false }
}

module.exports = { stretch }
