/**
 * Tempo detection for imported audio. The grid of a DAW only needs two things
 * from a song: how long a beat is, and where the first one lands. This uses an
 * onset envelope (positive log-energy flux) and its autocorrelation, with a
 * mild prior around 120 BPM so half/double-time readings do not win by accident.
 */

export type BeatGuess = {
  /** detected tempo, in BPM */
  bpm: number
  /** seconds from the start of the analysed audio to the first beat */
  firstBeat: number
  /** 0..1, how much the winning period stands out from the rest */
  confidence: number
}

const MIN_BPM = 60
const MAX_BPM = 200
const PRIOR_BPM = 120
/** width of the tempo prior, in octaves */
const PRIOR_WIDTH = 0.55
const FRAME = 1024
const HOP = 512

/**
 * How sure the detector must be before its answer may touch the project. A
 * wrong tempo is worse than no tempo: it would move every click, grid line and
 * snap point of the song.
 */
export const MIN_TEMPO_CONFIDENCE = 0.8

/** Only a confident, in-range reading is allowed to change the session tempo. */
export function tempoIsTrustworthy(guess: BeatGuess): boolean {
  return (
    Number.isFinite(guess.bpm) &&
    guess.bpm >= 30 &&
    guess.bpm <= 300 &&
    Number.isFinite(guess.firstBeat) &&
    guess.firstBeat >= 0 &&
    Number.isFinite(guess.confidence) &&
    guess.confidence >= MIN_TEMPO_CONFIDENCE
  )
}

function emptyGuess(): BeatGuess {
  return { bpm: PRIOR_BPM, firstBeat: 0, confidence: 0 }
}

function movingAverage(values: Float32Array, window: number): Float32Array {
  const out = new Float32Array(values.length)
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= window) sum -= values[i - window]
    out[i] = sum / Math.min(i + 1, window)
  }
  return out
}

export function detectTempoFromSamples(samples: Float32Array, sampleRate: number): BeatGuess {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return emptyGuess()
  if (samples.length < sampleRate * 2) return emptyGuess()

  const frames = Math.floor((samples.length - FRAME) / HOP) + 1
  if (frames < 32) return emptyGuess()

  const energy = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    const start = f * HOP
    let sum = 0
    for (let i = 0; i < FRAME; i++) {
      const v = samples[start + i]
      sum += v * v
    }
    energy[f] = sum / FRAME
  }

  // positive flux of log energy: a transient is a rise, not a loud sustain
  const onset = new Float32Array(frames)
  let prev = Math.log1p(energy[0] * 1e4)
  for (let f = 1; f < frames; f++) {
    const cur = Math.log1p(energy[f] * 1e4)
    onset[f] = Math.max(0, cur - prev)
    prev = cur
  }

  // remove the slow component, so a loud section does not dominate the period
  const local = movingAverage(onset, Math.max(3, Math.round((0.35 * sampleRate) / HOP)))
  let sumSq = 0
  for (let i = 0; i < frames; i++) {
    onset[i] = Math.max(0, onset[i] - local[i])
    sumSq += onset[i] * onset[i]
  }
  const rms = Math.sqrt(sumSq / frames)
  if (!(rms > 1e-9)) return emptyGuess()
  for (let i = 0; i < frames; i++) onset[i] /= rms

  const hopTime = HOP / sampleRate
  const minLag = Math.max(2, Math.floor(60 / MAX_BPM / hopTime))
  const maxLag = Math.min(frames - 2, Math.ceil(60 / MIN_BPM / hopTime))
  if (maxLag <= minLag + 1) return emptyGuess()

  const ac = new Float32Array(maxLag + 2)
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0
    const n = frames - lag
    for (let i = 0; i < n; i++) sum += onset[i] * onset[i + lag]
    ac[lag] = sum / n
  }

  const weight = (lag: number) => {
    const bpm = 60 / (lag * hopTime)
    const octaves = Math.log2(bpm / PRIOR_BPM)
    return Math.exp(-0.5 * (octaves / PRIOR_WIDTH) ** 2)
  }

  let bestLag = minLag
  let bestScore = -Infinity
  let mean = 0
  let meanSq = 0
  let count = 0
  for (let lag = minLag; lag <= maxLag; lag++) {
    const score = ac[lag] * weight(lag)
    mean += score
    meanSq += score * score
    count += 1
    if (score > bestScore) {
      bestScore = score
      bestLag = lag
    }
  }
  mean /= count
  meanSq /= count
  const variance = Math.max(0, meanSq - mean * mean)
  const std = Math.sqrt(variance)
  const confidence = std > 1e-12 ? Math.max(0, Math.min(1, (bestScore - mean) / std / 5)) : 0

  // sub-frame period from the parabola through the winning lag and its neighbours
  let refinedLag = bestLag
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = ac[bestLag - 1] * weight(bestLag - 1)
    const y1 = bestScore
    const y2 = ac[bestLag + 1] * weight(bestLag + 1)
    const denom = y0 - 2 * y1 + y2
    if (Math.abs(denom) > 1e-12) {
      const delta = (0.5 * (y0 - y2)) / denom
      if (delta > -0.5 && delta < 0.5) refinedLag = bestLag + delta
    }
  }
  const bpm = 60 / (refinedLag * hopTime)
  const beat = 60 / bpm

  // which phase of the period carries the strongest onsets. The period is
  // fractional, so step by the exact lag instead of rounding it: at 100 BPM a
  // rounded 52-frame lag drifts more than 100 ms over twenty seconds.
  const lagInt = Math.max(2, Math.ceil(refinedLag))
  let bestOffset = 0
  let bestPhase = -Infinity
  for (let off = 0; off < lagInt; off++) {
    let sum = 0
    let n = 0
    for (let k = 0; ; k++) {
      const i = Math.round(off + k * refinedLag)
      if (i >= frames) break
      sum += onset[i]
      n += 1
    }
    const score = sum / Math.max(1, n)
    if (score > bestPhase) {
      bestPhase = score
      bestOffset = off
    }
  }

  // lock the phase to the actual transient instead of the frame grid
  let peak = bestOffset
  for (let d = -2; d <= 2; d++) {
    const i = bestOffset + d
    if (i >= 0 && i < frames && onset[i] > onset[peak]) peak = i
  }
  let firstBeat = peak * hopTime
  if (firstBeat > beat - 0.03) firstBeat = 0

  return {
    bpm: Math.round(bpm * 10) / 10,
    firstBeat: Math.round(firstBeat * 1000) / 1000,
    confidence: Math.round(confidence * 1000) / 1000,
  }
}

/** Detect from a decoded buffer, looking at up to `maxSeconds` per window. */
export function detectTempoFromBuffer(buffer: AudioBuffer, maxSeconds = 90): BeatGuess {
  const sr = buffer.sampleRate
  const analyze = (startSec: number): BeatGuess => {
    const from = Math.max(0, Math.min(buffer.duration - 2, startSec))
    const length = Math.min(buffer.length - Math.floor(from * sr), Math.floor(sr * maxSeconds))
    if (length < sr * 2) return emptyGuess()
    const mono = new Float32Array(length)
    const channels = Math.min(buffer.numberOfChannels, 2)
    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch)
      const base = Math.floor(from * sr)
      for (let i = 0; i < length; i++) mono[i] += data[base + i] / channels
    }
    const guess = detectTempoFromSamples(mono, sr)
    if (from > 0 && guess.confidence > 0) {
      // bring the phase back to the timeline; a beat after zero is enough
      const beat = 60 / guess.bpm
      guess.firstBeat = Math.round(((from + guess.firstBeat) % beat) * 1000) / 1000
    }
    return guess
  }

  const first = analyze(0)
  if (first.confidence >= 0.15 || buffer.duration <= maxSeconds * 1.5) return first

  // a quiet intro or a free-time section: try the body of the song too
  let best = first
  for (const at of [buffer.duration * 0.3, buffer.duration * 0.6]) {
    const guess = analyze(at)
    if (guess.confidence > best.confidence) best = guess
  }
  return best
}
