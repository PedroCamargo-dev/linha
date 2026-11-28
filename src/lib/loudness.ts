/**
 * ITU-R BS.1770 loudness, the same measure streaming services use. Two
 * biquads (a shelf and a high-pass, the "K-weighting"), 400 ms blocks with a
 * 100 ms hop, an absolute gate at -70 LUFS and a relative gate 10 LU below the
 * ungated loudness. Channel weights follow the 5.1 table; stereo is 1/1.
 */

export type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number }

/** Shelf + high-pass coefficients for any sample rate. */
export function kWeighting(sampleRate: number): [Biquad, Biquad] {
  const shelf = (() => {
    const G = 3.999843853973347
    const Q = 0.7071752369554196
    const fc = 1681.974450955533
    const K = Math.tan((Math.PI * fc) / sampleRate)
    const Vh = Math.pow(10, G / 20)
    const Vb = Math.pow(Vh, 0.4996667741545416)
    const a0 = 1 + K / Q + K * K
    return {
      b0: (Vh + (Vb * K) / Q + K * K) / a0,
      b1: (2 * (K * K - Vh)) / a0,
      b2: (Vh - (Vb * K) / Q + K * K) / a0,
      a1: (2 * (K * K - 1)) / a0,
      a2: (1 - K / Q + K * K) / a0,
    }
  })()

  const highpass = (() => {
    const Q = 0.5003270373238773
    const fc = 38.13547087602444
    const K = Math.tan((Math.PI * fc) / sampleRate)
    const a0 = 1 + K / Q + K * K
    return {
      b0: 1,
      b1: -2,
      b2: 1,
      a1: (2 * (K * K - 1)) / a0,
      a2: (1 - K / Q + K * K) / a0,
    }
  })()

  return [shelf, highpass]
}

export function applyBiquad(input: Float32Array, q: Biquad): Float32Array {
  const out = new Float32Array(input.length)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i]
    const y0 = q.b0 * x0 + q.b1 * x1 + q.b2 * x2 - q.a1 * y1 - q.a2 * y2
    out[i] = y0
    x2 = x1
    x1 = x0
    y2 = y1
    y1 = y0
  }
  return out
}

export function kWeightChannel(input: Float32Array, sampleRate: number): Float32Array {
  const [shelf, highpass] = kWeighting(sampleRate)
  return applyBiquad(applyBiquad(input, shelf), highpass)
}

/** BS.1770 channel weights for up to 6 channels; LFE is ignored. */
export function channelWeights(channels: number): number[] {
  if (channels <= 2) return Array.from({ length: channels }, () => 1)
  if (channels === 4) return [1, 1, 1.41, 1.41]
  return [1, 1, 1, 0, 1.41, 1.41]
}

const BLOCK = 0.4
const HOP = 0.1

type Block = { energy: number; loudness: number }

function blocksOf(channels: Float32Array[], sampleRate: number, weights: number[]): Block[] {
  const frames = channels[0]?.length ?? 0
  const per = Math.round(BLOCK * sampleRate)
  const hop = Math.round(HOP * sampleRate)
  if (frames < per) return []
  const weighted = channels.map((data, c) => ({ data, weight: weights[c] ?? 1 }))
  const out: Block[] = []
  for (let start = 0; start + per <= frames; start += hop) {
    let energy = 0
    for (const { data, weight } of weighted) {
      if (!weight) continue
      let sum = 0
      for (let i = start; i < start + per; i++) sum += data[i] * data[i]
      energy += (weight * sum) / per
    }
    out.push({ energy, loudness: -0.691 + 10 * Math.log10(Math.max(energy, 1e-12)) })
  }
  return out
}

function meanEnergy(blocks: Block[], above: number): number {
  let sum = 0
  let n = 0
  for (const b of blocks) {
    if (b.loudness <= above) continue
    sum += b.energy
    n += 1
  }
  return n ? sum / n : 0
}

/** Integrated loudness in LUFS; -Infinity for silence. */
export function integratedLoudness(
  channels: Float32Array[],
  sampleRate: number,
  weights: number[] = channelWeights(channels.length),
): number {
  if (!channels.length) return -Infinity
  const filtered = channels.map((c) => kWeightChannel(c, sampleRate))
  const blocks = blocksOf(filtered, sampleRate, weights)
  if (!blocks.length) return -Infinity

  const absolute = blocks.filter((b) => b.loudness > -70)
  if (!absolute.length) return -Infinity
  const ungated = -0.691 + 10 * Math.log10(meanEnergy(absolute, -70))
  const relativeGate = ungated - 10
  const gated = blocks.filter((b) => b.loudness > -70 && b.loudness > relativeGate)
  if (!gated.length) return -Infinity
  const energy = meanEnergy(gated, Math.max(-70, relativeGate))
  return -0.691 + 10 * Math.log10(Math.max(energy, 1e-12))
}

export type NormalizeResult = {
  measured: number
  /** gain the target asked for */
  gainDb: number
  /** gain actually applied, limited by the ceiling */
  appliedDb: number
  achieved: number
  limited: boolean
}

/**
 * Scale a rendered buffer to a loudness target without crossing the ceiling.
 * When the target would clip, the gain stops at the ceiling and the result
 * reports the loudness actually reached instead of pretending.
 */
export function normalizeBuffer(
  buffer: AudioBuffer,
  targetLufs: number,
  ceilingDb = -0.3,
): NormalizeResult {
  const channels: Float32Array[] = []
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c))
  const measured = integratedLoudness(channels, buffer.sampleRate)
  let peak = 0
  for (const data of channels) for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
  const gainDb = targetLufs - measured
  const ceilingGain = peak > 0 ? ceilingDb - 20 * Math.log10(peak) : Infinity
  const appliedDb = Math.max(-24, Math.min(gainDb, ceilingGain))
  const gain = Math.pow(10, appliedDb / 20)
  if (gain !== 1) {
    for (const data of channels) for (let i = 0; i < data.length; i++) data[i] *= gain
  }
  return {
    measured,
    gainDb,
    appliedDb,
    achieved: measured + appliedDb,
    limited: appliedDb < gainDb - 1e-6,
  }
}
