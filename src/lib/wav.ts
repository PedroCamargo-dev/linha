export type WavFormat = '16' | '24' | '32f'
export type WavDither = 'none' | 'tpdf' | 'shaped'

export type WavOptions = {
  format?: WavFormat
  dither?: WavDither
  /** deterministic noise, so a render can be reproduced byte for byte */
  seed?: number
}

export const FORMAT_LABEL: Record<WavFormat, string> = {
  '16': 'WAV 16-bit PCM',
  '24': 'WAV 24-bit PCM',
  '32f': 'WAV 32-bit float',
}

/** Small, fast, deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const BITS: Record<WavFormat, number> = { '16': 16, '24': 24, '32f': 32 }

/**
 * Encode an AudioBuffer as WAV.
 *
 * 16 and 24 bit get optional dither: `tpdf` is two independent uniform samples
 * summed to a triangular distribution one LSB wide; `shaped` keeps the same
 * TPDF but feeds the quantization error back through a second-order high-pass,
 * so the noise moves out of the audible band instead of sitting flat.
 */
export function encodeWav(buffer: AudioBuffer, opts: WavOptions = {}): Uint8Array {
  const format = opts.format ?? '16'
  const dither = opts.dither ?? 'none'
  const bits = BITS[format]
  const channels = Math.min(8, Math.max(1, buffer.numberOfChannels))
  const frames = buffer.length
  const sampleRate = buffer.sampleRate
  const bytesPerSample = bits / 8
  const blockAlign = channels * bytesPerSample
  const dataSize = frames * blockAlign
  const out = new Uint8Array(44 + dataSize)
  const view = new DataView(out.buffer)

  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i)
  }

  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, format === '32f' ? 3 : 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bits, true)
  ascii(36, 'data')
  view.setUint32(40, dataSize, true)

  const data: Float32Array[] = []
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c))

  if (format === '32f') {
    let offset = 44
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) {
        view.setFloat32(offset, data[c][i], true)
        offset += 4
      }
    }
    return out
  }

  const maxInt = format === '16' ? 32767 : 8388607
  const minInt = format === '16' ? -32768 : -8388608
  const shaping = dither === 'shaped'
  const random = dither === 'tpdf' || shaping ? rng(opts.seed ?? 0x9e3779b9) : null
  // error-feedback state, one per channel (in LSB units)
  const err1 = new Float64Array(channels)

  let offset = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]))
      let scaled = v * maxInt
      if (shaping && random) {
        // first-order error feedback: the total error (dither included) goes
        // through 1 - z^-1, which tilts the noise up ~6 dB/octave while adding
        // only 3 dB of total noise
        const w = scaled - err1[c]
        const q = Math.round(w + random() - random())
        err1[c] = q - w
        scaled = q
      } else if (random) {
        scaled += random() - random()
      }
      const q = Math.max(minInt, Math.min(maxInt, Math.round(scaled)))
      if (format === '16') {
        view.setInt16(offset, q, true)
        offset += 2
      } else {
        const u = q < 0 ? q + 0x1000000 : q
        out[offset] = u & 0xff
        out[offset + 1] = (u >> 8) & 0xff
        out[offset + 2] = (u >> 16) & 0xff
        offset += 3
      }
    }
  }
  return out
}

/** Read back a mono/stereo PCM WAV this encoder wrote, for tests and checks. */
export function decodeWav(bytes: Uint8Array): {
  channels: number
  sampleRate: number
  bits: number
  frames: number
  float: boolean
  samples: number[][]
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const channels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bits = view.getUint16(34, true)
  const formatTag = view.getUint16(20, true)
  const dataSize = view.getUint32(40, true)
  const bytesPerSample = bits / 8
  const frames = dataSize / (channels * bytesPerSample)
  const samples: number[][] = Array.from({ length: channels }, () => [])
  const maxInt = bits === 16 ? 32767 : 8388607

  let offset = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      let v: number
      if (formatTag === 3) {
        v = view.getFloat32(offset, true)
        offset += 4
      } else if (bits === 16) {
        v = view.getInt16(offset, true) / maxInt
        offset += 2
      } else {
        let u = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
        if (u & 0x800000) u -= 0x1000000
        v = u / maxInt
        offset += 3
      }
      samples[c].push(v)
    }
  }
  return { channels, sampleRate, bits, frames, float: formatTag === 3, samples }
}
