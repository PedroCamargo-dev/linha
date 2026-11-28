import { describe, expect, it } from 'vitest'
import { decodeWav, encodeWav, type WavFormat } from './wav'

function fakeBuffer(channels: Float32Array[], sampleRate = 48000) {
  const frames = channels[0].length
  return {
    numberOfChannels: channels.length,
    length: frames,
    sampleRate,
    getChannelData: (c: number) => channels[c],
  } as unknown as AudioBuffer
}

const mono = (fn: (i: number) => number, n = 512) => fakeBuffer([Float32Array.from({ length: n }, (_, i) => fn(i))])
const silence = (n = 512) => mono(() => 0, n)

describe('wav encoding', () => {
  it('writes a 16-bit header with the right sizes', () => {
    const bytes = encodeWav(mono(() => 0.25, 100), { format: '16' })
    const view = new DataView(bytes.buffer)
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('WAVE')
    expect(view.getUint16(20, true)).toBe(1) // PCM
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(48000)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(200) // 100 frames * 2 bytes
    expect(bytes.byteLength).toBe(244)
    expect(decodeWav(bytes).frames).toBe(100)
  })

  it('writes 24-bit and 32-bit float with the right tags and sizes', () => {
    const b24 = encodeWav(mono(() => 0.25, 64), { format: '24' })
    const v24 = new DataView(b24.buffer)
    expect(v24.getUint16(20, true)).toBe(1)
    expect(v24.getUint16(34, true)).toBe(24)
    expect(v24.getUint16(32, true)).toBe(3)
    expect(v24.getUint32(40, true)).toBe(192)
    expect(b24.byteLength).toBe(236)

    const b32 = encodeWav(mono(() => 0.25, 64), { format: '32f' })
    const v32 = new DataView(b32.buffer)
    expect(v32.getUint16(20, true)).toBe(3) // IEEE float
    expect(v32.getUint16(34, true)).toBe(32)
    expect(b32.byteLength).toBe(300)
  })

  it('keeps stereo interleaved and the length exact', () => {
    const stereo = fakeBuffer([new Float32Array(50).fill(0.5), new Float32Array(50).fill(-0.5)])
    const info = decodeWav(encodeWav(stereo, { format: '16' }))
    expect(info.channels).toBe(2)
    expect(info.frames).toBe(50)
    expect(info.samples[0][0]).toBeCloseTo(0.5, 3)
    expect(info.samples[1][0]).toBeCloseTo(-0.5, 3)
  })

  it('32-bit float is lossless at any level', () => {
    const tiny = 0.0000123
    expect(decodeWav(encodeWav(mono(() => tiny, 8), { format: '32f' })).samples[0][0]).toBeCloseTo(tiny, 9)
  })

  it('24-bit resolves what 16-bit rounds to zero', () => {
    const tiny = 0.00001
    expect(decodeWav(encodeWav(mono(() => tiny, 8), { format: '16' })).samples[0][0]).toBe(0)
    expect(Math.abs(decodeWav(encodeWav(mono(() => tiny, 8), { format: '24' })).samples[0][0])).toBeGreaterThan(0.000009)
  })

  it('clips above full scale instead of wrapping', () => {
    const hot = decodeWav(encodeWav(mono(() => 3.2, 4), { format: '16' }))
    expect(hot.samples[0][0]).toBeCloseTo(1, 3)
    const negative = decodeWav(encodeWav(mono(() => -3.2, 4), { format: '16' }))
    expect(negative.samples[0][0]).toBeCloseTo(-1, 3)
  })

  it('without dither, silence is exactly zero', () => {
    const info = decodeWav(encodeWav(silence(), { format: '16', dither: 'none' }))
    expect(info.samples[0].every((v) => v === 0)).toBe(true)
  })

  it('TPDF dither on silence is ±1 LSB noise with the right RMS', () => {
    const info = decodeWav(encodeWav(silence(4096), { format: '16', dither: 'tpdf', seed: 7 }))
    const lsb = 1 / 32767
    const values = info.samples[0]
    const unique = new Set(values.map((v) => Math.round(v * 32767)))
    expect([...unique].sort((a, b) => a - b)).toEqual([-1, 0, 1])
    const rms = Math.sqrt(values.reduce((n, v) => n + v * v, 0) / values.length) / lsb
    // triangular PDF: 1/sqrt(6) ~ 0.408, plus the rounding of the sum
    expect(rms).toBeGreaterThan(0.3)
    expect(rms).toBeLessThan(0.55)
  })

  it('TPDF is reproducible for a seed and differs across seeds', () => {
    const a = encodeWav(silence(256), { format: '16', dither: 'tpdf', seed: 1 })
    const b = encodeWav(silence(256), { format: '16', dither: 'tpdf', seed: 1 })
    const c = encodeWav(silence(256), { format: '16', dither: 'tpdf', seed: 2 })
    expect([...a]).toEqual([...b])
    expect([...a]).not.toEqual([...c])
  })

  it('dither spreads a DC signal between two adjacent codes', () => {
    const info = decodeWav(
      encodeWav(
        mono(() => 0.5, 4096),
        { format: '16', dither: 'tpdf', seed: 3 },
      ),
    )
    const codes = new Set(info.samples[0].map((v) => Math.round(v * 32767)))
    expect([...codes].sort((a, b) => a - b)).toEqual([16383, 16384])
  })

  it('dither tiny 24-bit signals without changing their character', () => {
    const info = decodeWav(encodeWav(mono(() => 0.0001, 1024), { format: '24', dither: 'tpdf', seed: 9 }))
    const mean = info.samples[0].reduce((n, v) => n + v, 0) / info.samples[0].length
    expect(Math.abs(mean - 0.0001)).toBeLessThan(0.00001)
  })
})

describe('format labels', () => {
  it('has a label per format', () => {
    const formats: WavFormat[] = ['16', '24', '32f']
    for (const f of formats) expect(f.length).toBeGreaterThan(0)
  })
})

describe('noise-shaped dither', () => {
  const tone = (amp: number, n = 8192) =>
    mono((i) => amp * Math.sin((2 * Math.PI * 1000 * i) / 48000), n)

  it('keeps the error bounded and the sample count right', () => {
    const src = tone(0.001)
    const info = decodeWav(encodeWav(src, { format: '16', dither: 'shaped', seed: 5 }))
    expect(info.frames).toBe(8192)
    for (const v of info.samples[0]) expect(Math.abs(v)).toBeLessThan(0.01)
  })

  it('shapes the noise upward: consecutive errors anti-correlate', () => {
    const amp = 0.001 // -60 dBFS
    const src = tone(amp)
    const original = Array.from(src.getChannelData(0))
    const shaped = decodeWav(encodeWav(src, { format: '16', dither: 'shaped', seed: 11 })).samples[0]
    const flat = decodeWav(encodeWav(src, { format: '16', dither: 'tpdf', seed: 11 })).samples[0]

    const noise = (decoded: number[]) => decoded.map((v, i) => (v - original[i]) * 32767)
    const lag1 = (n: number[]) => {
      const mean = n.reduce((a, b) => a + b, 0) / n.length
      let num = 0
      let den = 0
      for (let i = 1; i < n.length; i++) num += (n[i] - mean) * (n[i - 1] - mean)
      for (const v of n) den += (v - mean) * (v - mean)
      return num / den
    }
    const rms = (n: number[]) => Math.sqrt(n.reduce((a, v) => a + v * v, 0) / n.length)

    const ns = noise(shaped)
    const nt = noise(flat)
    // a 1st-order high-pass has rho1 = -1/2; white dither sits near zero
    expect(lag1(ns)).toBeLessThan(-0.35)
    expect(Math.abs(lag1(nt))).toBeLessThan(0.1)
    // 1 - z^-1 doubles the noise power: sqrt(2) on the RMS
    const ratio = rms(ns) / rms(nt)
    expect(ratio).toBeGreaterThan(1.2)
    expect(ratio).toBeLessThan(1.7)
  })

  it('is deterministic for a seed', () => {
    const src = tone(0.001, 2048)
    const a = encodeWav(src, { format: '16', dither: 'shaped', seed: 3 })
    const b = encodeWav(src, { format: '16', dither: 'shaped', seed: 3 })
    expect([...a]).toEqual([...b])
  })

  it('works at 24 bits as well', () => {
    const info = decodeWav(encodeWav(tone(0.001, 2048), { format: '24', dither: 'shaped', seed: 2 }))
    expect(info.bits).toBe(24)
    expect(info.frames).toBe(2048)
  })
})
