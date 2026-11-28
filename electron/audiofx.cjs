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
  // ffmpeg accepts 0.5..100 per filter; chain outside that window
  const parts = []
  let f = factor
  while (f < 0.5) {
    parts.push('atempo=0.5')
    f /= 0.5
  }
  while (f > 2) {
    parts.push('atempo=2')
    f /= 2
  }
  parts.push(`atempo=${f.toFixed(6)}`)
  return parts.join(',')
}

/** list the chunks of a RIFF/WAVE file */
function wavChunks(buf) {
  const out = []
  let off = 12
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (off + 8 + size > buf.length) break
    out.push({ id, off, size, body: off + 8 })
    off += 8 + size + (size % 2)
  }
  return out
}

function wavInfo(buf) {
  const list = wavChunks(buf)
  const fmt = list.find((c) => c.id === 'fmt ')
  const data = list.find((c) => c.id === 'data')
  const channels = fmt ? buf.readUInt16LE(fmt.body + 2) : 1
  const sampleRate = fmt ? buf.readUInt32LE(fmt.body + 4) : 48000
  const bits = fmt ? buf.readUInt16LE(fmt.body + 14) : 16
  const blockAlign = channels * (bits / 8)
  const frames = data ? Math.floor(data.size / blockAlign) : 0
  return { channels, sampleRate, bits, blockAlign, frames, dataAt: data ? data.body : 0, list }
}

/**
 * Rubber Band can come back a few milliseconds short. A DAW cannot afford that
 * drift: rewrite the file with exactly `expectedFrames` of PCM, padding with
 * silence or trimming the tail. Non-data chunks (fmt, LIST/INFO) are kept.
 */
function fitFrames(buf, expectedFrames) {
  const info = wavInfo(buf)
  if (!info.blockAlign || info.frames === expectedFrames) return buf

  const keep = info.list.filter((c) => c.id !== 'data')
  const parts = [Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]
  for (const c of keep) {
    const body = buf.subarray(c.body, c.body + c.size)
    const head = Buffer.alloc(8)
    head.write(c.id, 0, 'ascii')
    head.writeUInt32LE(c.size, 4)
    parts.push(head, body)
    if (c.size % 2) parts.push(Buffer.alloc(1))
  }
  const dataSize = expectedFrames * info.blockAlign
  const header = Buffer.alloc(8)
  header.write('data', 0, 'ascii')
  header.writeUInt32LE(dataSize, 4)
  parts.push(header)

  const copyFrames = Math.min(info.frames, expectedFrames)
  const payload = Buffer.alloc(dataSize)
  if (info.dataAt) buf.copy(payload, 0, info.dataAt, info.dataAt + copyFrames * info.blockAlign)
  parts.push(payload)

  const out = Buffer.concat(parts)
  out.writeUInt32LE(out.length - 8, 4)
  return out
}

/** sample rate out of a PCM WAV header */
function wavSampleRate(buf) {
  try {
    return wavInfo(buf).sampleRate || 48000
  } catch {
    return 48000
  }
}

/**
 * Per-clip transform: pitch in semitones and a duration factor. Rubber Band is
 * used when the ffmpeg build has it (better transients); otherwise the classic
 * asetrate + aresample + atempo chain, which is exact but blunter.
 */
async function transform({ data, semitones = 0, stretch = 1 }) {
  const semis = Math.max(-24, Math.min(24, Math.round(Number(semitones) || 0)))
  const s = Math.max(0.25, Math.min(4, Number(stretch) || 1))
  if (semis === 0 && s === 1) return { ok: true, bytes: data, semitones: 0, stretch: 1, cached: true, engine: 'none' }

  const input = Buffer.from(data)
  const hash = crypto
    .createHash('sha1')
    .update(input)
    .update(`@v2@p${semis}@s${s.toFixed(4)}`)
    .digest('hex')
    .slice(0, 20)
  const dir = cacheDir()
  const out = path.join(dir, `${hash}.wav`)
  await fs.mkdir(dir, { recursive: true })

  try {
    const cached = await fs.readFile(out)
    if (cached.length > 44) {
      return { ok: true, bytes: new Uint8Array(cached), semitones: semis, stretch: s, cached: true, engine: 'cache' }
    }
  } catch {
    /* not cached yet */
  }

  const tmpIn = path.join(dir, `${hash}.in`)
  await fs.writeFile(tmpIn, input)
  const sr = wavSampleRate(input)
  const pitch = Math.pow(2, semis / 12)
  // rubberband's tempo is a playback-speed factor, the inverse of our stretch
  const rubber = `rubberband=pitch=${pitch.toFixed(8)}:tempo=${(1 / s).toFixed(8)}`
  const fallback = [`asetrate=${Math.round(sr * pitch)}`, `aresample=${sr}`, atempoChain(pitch / s)].join(',')

  const runFilter = (filter) =>
    run('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmpIn, '-filter:a', filter, '-c:a', 'pcm_s16le', out])

  let engine = 'rubberband'
  let res = await runFilter(rubber)
  if (res.code !== 0) {
    engine = 'atempo'
    res = await runFilter(fallback)
  }
  fs.rm(tmpIn, { force: true }).catch(() => {})

  if (res.code !== 0) {
    return { ok: false, error: `ffmpeg falhou: ${res.stderr.split('\n').slice(-3).join(' ')}` }
  }
  let bytes = await fs.readFile(out)
  if (s !== 1) {
    bytes = fitFrames(bytes, Math.round(wavInfo(input).frames * s))
    await fs.writeFile(out, bytes).catch(() => {})
  }
  return { ok: true, bytes: new Uint8Array(bytes), semitones: semis, stretch: s, cached: false, engine }
}

function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true })
    let stderr = ''
    let stdout = ''
    child.stderr.on('data', (b) => {
      stderr = (stderr + b.toString()).slice(-8000)
    })
    child.stdout.on('data', (b) => {
      stdout = (stdout + b.toString()).slice(-200000)
    })
    child.on('error', (err) => resolve({ code: -1, stderr: String(err.message), stdout: '' }))
    child.on('close', (code) => resolve({ code, stderr, stdout }))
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

const CODECS = {
  flac: { encoder: 'flac', args: ['-c:a', 'flac', '-compression_level', '5'] },
  mp3: { encoder: 'libmp3lame', args: ['-c:a', 'libmp3lame', '-b:a', '320k'] },
  ogg: { encoder: 'libvorbis', args: ['-c:a', 'libvorbis', '-q:a', '6'] },
}

let encoderCache = null
async function encoders() {
  if (!encoderCache) {
    const res = await run('ffmpeg', ['-hide_banner', '-encoders'])
    const names = new Set()
    const text = `${res.stdout || ''}\n${res.stderr || ''}`
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*A[.\w]*\s+(\S+)/)
      if (m) names.add(m[1])
    }
    encoderCache = names
  }
  const has = (name) => encoderCache.has(name)
  return {
    flac: has('flac'),
    mp3: has('libmp3lame'),
    ogg: has('libvorbis'),
    names: [...encoderCache].sort(),
  }
}

/**
 * Container conversion. WAV passes through untouched; FLAC, MP3 and OGG go
 * through ffmpeg. A missing encoder gives a message the UI can show, instead
 * of a silent failure or a file full of nothing.
 */
async function encode({ data, format = 'wav', encoder = null }) {
  if (format === 'wav') return { ok: true, bytes: data, format }
  const spec = CODECS[format]
  if (!spec) return { ok: false, error: `formato desconhecido: ${format}` }
  const name = encoder || spec.encoder
  const available = await encoders()
  const known = available.names.includes(name)
  if (!known) {
    return {
      ok: false,
      error: `encoder "${name}" não está disponível neste ffmpeg — exporte WAV/FLAC ou instale um build com ${name}`,
    }
  }

  const input = Buffer.from(data)
  const hash = crypto
    .createHash('sha1')
    .update(input)
    .update(`@${format}@${name}`)
    .digest('hex')
    .slice(0, 20)
  const dir = cacheDir()
  await fs.mkdir(dir, { recursive: true })
  const out = path.join(dir, `${hash}.${format}`)
  const tmpIn = path.join(dir, `${hash}.enc.wav`)
  await fs.writeFile(tmpIn, input)
  const args = ['-y', '-loglevel', 'error', '-i', tmpIn]
  if (encoder) args.push('-c:a', encoder)
  else args.push(...spec.args)
  args.push(out)
  const res = await run('ffmpeg', args)
  fs.rm(tmpIn, { force: true }).catch(() => {})
  if (res.code !== 0) {
    return { ok: false, error: `ffmpeg falhou: ${res.stderr.split('\n').slice(-3).join(' ')}` }
  }
  const bytes = await fs.readFile(out)
  return { ok: true, bytes: new Uint8Array(bytes), format, encoder: name }
}

module.exports = { stretch, transform, encode, encoders }
