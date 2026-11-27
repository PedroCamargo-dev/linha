/**
 * Synthetic demo session. Real audio, generated here — not a picture of audio.
 * Four stems, 128 BPM, eight bars, so the interface has something to show on
 * first run and so the transport can be trusted before any file is imported.
 */
export type DemoStem = { name: string; color: number; buffer: AudioBuffer; source: string }

const BPM = 128
const BEAT = 60 / BPM
const BAR = BEAT * 4
const BARS = 8
const DURATION = BAR * BARS

const CHORDS = [
  [57, 60, 64, 67], // Am7
  [53, 57, 60, 64], // Fmaj7
  [48, 52, 55, 59], // Cmaj7
  [55, 59, 62, 64], // G6
]

const MELODY = [
  [69, 72, 76],
  [72, 69, 65],
  [67, 72, 76],
  [74, 71, 67],
]

const freq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12)

export function buildDemo(ctx: AudioContext): DemoStem[] {
  const sr = ctx.sampleRate
  const len = Math.ceil(DURATION * sr)
  const drums = new Float32Array(len)
  const bass = new Float32Array(len)
  const other = new Float32Array(len)
  const vocals = new Float32Array(len)

  let seed = 20261127
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return (seed / 2147483648 - 1) * 0.9
  }

  const add = (dst: Float32Array, at: number, dur: number, fn: (t: number) => number) => {
    const i0 = Math.floor(at * sr)
    const n = Math.floor(dur * sr)
    for (let i = 0; i < n; i++) {
      const idx = i0 + i
      if (idx >= len) break
      dst[idx] += fn(i / sr)
    }
  }

  for (let bar = 0; bar < BARS; bar++) {
    const t0 = bar * BAR
    const chord = CHORDS[bar % 4]

    // ---- drums
    const kicks = [0, 1.75, 2.5, 3]
    for (const b of kicks) {
      add(drums, t0 + b * BEAT, 0.42, (t) => {
        const f = 48 + 92 * Math.exp(-t * 34)
        return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 8.5) * 0.9
      })
    }
    for (const b of [1, 3]) {
      add(drums, t0 + b * BEAT, 0.22, (t) => {
        const body = Math.sin(2 * Math.PI * 186 * t) * Math.exp(-t * 26) * 0.22
        const snap = noise() * Math.exp(-t * 42) * 0.55
        return body + snap
      })
    }
    for (let i = 0; i < 8; i++) {
      const at = t0 + i * BEAT * 0.5
      const open = i === 7
      add(drums, at, open ? 0.16 : 0.06, (t) => {
        const n = noise()
        return n * Math.exp(-t * (open ? 26 : 78)) * 0.16
      })
    }
    // a tambourine-ish shaker on the offbeat keeps the bar alive
    add(drums, t0 + 2.75 * BEAT, 0.3, (t) => noise() * Math.exp(-t * 18) * 0.05)

    // ---- bass
    const root = chord[0] - 12
    const hits: Array<[number, number, number]> = [
      [0, root, 0.5],
      [1.5, root, 0.28],
      [2, root + 7, 0.4],
      [3.25, root, 0.3],
      [3.5, root - 12, 0.22],
    ]
    for (const [b, note, dur] of hits) {
      const f = freq(note)
      add(bass, t0 + b * BEAT, dur + 0.18, (t) => {
        const env = Math.min(1, t / 0.008) * Math.exp(-t * 2.4)
        const s = Math.sin(2 * Math.PI * f * t) * 0.62 + Math.sin(2 * Math.PI * f * 2 * t) * 0.16
        return s * env * 0.55
      })
    }

    // ---- other: e-piano chord stabs
    for (const stab of [0.5, 2.75]) {
      for (const note of chord) {
        const f = freq(note)
        add(other, t0 + stab * BEAT, 1.1, (t) => {
          const env = Math.min(1, t / 0.01) * Math.exp(-t * 3.1)
          const s =
            Math.sin(2 * Math.PI * f * t) * 0.5 +
            Math.sin(2 * Math.PI * f * 2.01 * t) * 0.12 +
            Math.sin(2 * Math.PI * f * 3.02 * t) * 0.05
          return s * env * 0.14
        })
      }
    }
    // pad underneath, slow
    for (const note of chord.map((n) => n + 12)) {
      const f = freq(note)
      add(other, t0, BAR, (t) => {
        const env = Math.min(1, t / 0.5) * Math.min(1, (BAR - t) / 0.5)
        return Math.sin(2 * Math.PI * f * t) * env * 0.028
      })
    }

    // ---- vocals: a phrase, not a melody exercise
    const phrase = MELODY[bar % 4]
    phrase.forEach((note, i) => {
      const at = t0 + (i === 0 ? 0.25 : i === 1 ? 1.5 : 2.5) * BEAT
      const hold = i === 0 ? 0.85 : 0.55
      const f = freq(note)
      add(vocals, at, hold + 0.3, (t) => {
        const vib = 1 + Math.sin(2 * Math.PI * 5.2 * t) * 0.0055
        const env = Math.min(1, t / 0.07) * Math.min(1, Math.max(0, (hold + 0.28 - t) / 0.26))
        const s =
          Math.sin(2 * Math.PI * f * vib * t) * 0.6 +
          Math.sin(2 * Math.PI * f * 2 * vib * t) * 0.14 +
          Math.sin(2 * Math.PI * f * 0.5 * t) * 0.06
        return s * env * 0.2
      })
    })
  }

  // gentle master trim so nothing clips
  for (const arr of [drums, bass, other, vocals]) {
    for (let i = 0; i < len; i++) arr[i] = Math.tanh(arr[i] * 1.1) * 0.8
  }

  const make = (data: Float32Array) => {
    const buf = ctx.createBuffer(1, len, sr)
    buf.getChannelData(0).set(data)
    return buf
  }

  return [
    { name: 'Bateria', color: 1, buffer: make(drums), source: 'DEMO · SINTÉTICA' },
    { name: 'Baixo', color: 2, buffer: make(bass), source: 'DEMO · SINTÉTICA' },
    { name: 'Outros', color: 3, buffer: make(other), source: 'DEMO · SINTÉTICA' },
    { name: 'Vocal', color: 0, buffer: make(vocals), source: 'DEMO · SINTÉTICA' },
  ]
}

export const DEMO_DURATION = DURATION
