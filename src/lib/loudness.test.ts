import { describe, expect, it } from 'vitest'
import {
  channelWeights,
  integratedLoudness,
  kWeighting,
  loudnessRange,
  normalizeBuffer,
  truePeakDb,
} from './loudness'

const SR = 48000

function tone(amp: number, seconds = 3, freq = 1000, channels = 1): Float32Array[] {
  const n = Math.round(SR * seconds)
  return Array.from({ length: channels }, () => {
    const data = new Float32Array(n)
    for (let i = 0; i < n; i++) data[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR)
    return data
  })
}

describe('K-weighting', () => {
  it('builds finite coefficients at any rate', () => {
    for (const sr of [44100, 48000, 96000]) {
      const [shelf, hp] = kWeighting(sr)
      for (const v of Object.values(shelf).concat(Object.values(hp))) expect(Number.isFinite(v)).toBe(true)
    }
  })
})

describe('integrated loudness', () => {
  it('matches the EBU reference for a -20 dBFS 1 kHz tone (-23.0 LUFS)', () => {
    // ffmpeg ebur128 reports -23.0 LUFS for this exact file
    const lufs = integratedLoudness(tone(0.1), SR)
    expect(lufs).toBeGreaterThan(-23.2)
    expect(lufs).toBeLessThan(-22.8)
  })

  it('adds 3 LU when the same signal is on both channels', () => {
    const mono = integratedLoudness(tone(0.1), SR)
    const stereo = integratedLoudness(tone(0.1, 3, 1000, 2), SR)
    expect(stereo - mono).toBeCloseTo(3.01, 1)
  })

  it('tracks level: +6 dB of signal is +6 LU', () => {
    const a = integratedLoudness(tone(0.1), SR)
    const b = integratedLoudness(tone(0.2), SR)
    expect(b - a).toBeCloseTo(6.02, 1)
  })

  it('is -Infinity for silence', () => {
    expect(integratedLoudness([new Float32Array(SR)], SR)).toBe(-Infinity)
  })

  it('gates a quiet tail out of the average', () => {
    const loud = tone(0.1, 1)
    const tail = new Float32Array(SR * 2)
    const channels = [new Float32Array(loud[0].length + tail.length)]
    channels[0].set(loud[0], 0)
    channels[0].set(tail, loud[0].length)
    const withTail = integratedLoudness(channels, SR)
    const withoutTail = integratedLoudness(loud, SR)
    expect(Math.abs(withTail - withoutTail)).toBeLessThan(1.0)
  })

  it('ignores LFE in a 5.1 layout', () => {
    expect(channelWeights(6)).toEqual([1, 1, 1, 0, 1.41, 1.41])
    const channels = tone(0.1, 3, 1000, 6)
    const silentLfe = channels.map((c, i) => (i === 3 ? new Float32Array(c.length) : c))
    expect(integratedLoudness(silentLfe, SR)).toBeCloseTo(integratedLoudness(channels, SR), 6)
  })
})

describe('normalization', () => {
  const fakeBuffer = (channels: Float32Array[], sampleRate = SR) =>
    ({
      numberOfChannels: channels.length,
      sampleRate,
      getChannelData: (c: number) => channels[c],
    }) as unknown as AudioBuffer

  it('reaches the target and reports the gain it applied', () => {
    const channels = tone(0.1, 3, 1000, 2)
    const before = integratedLoudness(channels, SR)
    const res = normalizeBuffer(fakeBuffer(channels), -14)
    expect(res.appliedDb).toBeCloseTo(-14 - before, 2)
    expect(res.achieved).toBeCloseTo(-14, 2)
    expect(res.limited).toBe(false)
  })

  it('stops at the ceiling instead of clipping', () => {
    const channels = tone(0.1, 3, 1000, 2)
    const res = normalizeBuffer(fakeBuffer(channels), 0)
    expect(res.limited).toBe(true)
    expect(res.appliedDb).toBeLessThan(res.gainDb)
    const peak = channels.reduce((m, c) => {
      for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i]))
      return m
    }, 0)
    expect(20 * Math.log10(peak)).toBeLessThanOrEqual(-0.29)
  })

  it('does nothing harmful when already on target', () => {
    const channels = tone(0.1, 3, 1000, 2)
    const before = integratedLoudness(channels, SR)
    const res = normalizeBuffer(fakeBuffer(channels), before)
    expect(res.appliedDb).toBeCloseTo(0, 1)
    expect(res.achieved).toBeCloseTo(before, 1)
  })
})

describe('true peak', () => {
  it('is close to the sample peak for a mid-frequency sine', () => {
    const channels = tone(0.5, 2, 1000, 1)
    const samplePeak = 20 * Math.log10(0.5)
    const tp = truePeakDb(channels)
    expect(tp).toBeGreaterThan(samplePeak - 0.2)
    expect(tp).toBeLessThan(samplePeak + 0.6)
  })

  it('finds inter-sample peaks that the samples miss', () => {
    // fs/4 sine with a 45 degree phase: every sample lands at A/sqrt(2), so the
    // sample peak under-reads by 3 dB while the true peak is A
    const amp = 0.9
    const n = SR
    const data = new Float32Array(n)
    for (let i = 0; i < n; i++) data[i] = amp * Math.sin((2 * Math.PI * (SR / 4) * i) / SR + Math.PI / 4)
    let samplePeak = 0
    for (const v of data) samplePeak = Math.max(samplePeak, Math.abs(v))
    const tp = truePeakDb([data])
    const sampleDb = 20 * Math.log10(samplePeak)
    // the 45 degree phase puts every sample at A/sqrt(2): the true peak is A
    expect(tp).toBeGreaterThan(sampleDb + 2.4)
    expect(tp).toBeLessThan(sampleDb + 3.4)
    expect(tp).toBeCloseTo(20 * Math.log10(amp), 1)
  })

  it('is -Infinity for silence', () => {
    expect(truePeakDb([new Float32Array(4800)])).toBe(-Infinity)
  })
})

describe('loudness range', () => {
  it('is near zero for a steady tone', () => {
    expect(loudnessRange(tone(0.1, 6), SR)).toBeLessThan(0.5)
  })

  it('grows when the level changes', () => {
    const n = SR * 8
    const data = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const amp = i < SR * 4 ? 0.3 : 0.03
      data[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / SR)
    }
    const lra = loudnessRange([data], SR)
    // 20 dB of level change over the second half
    expect(lra).toBeGreaterThan(5)
    expect(lra).toBeLessThan(25)
  })

  it('returns zero when there is not enough material', () => {
    expect(loudnessRange(tone(0.1, 1), SR)).toBe(0)
  })
})
