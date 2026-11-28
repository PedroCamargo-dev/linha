import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPRESSOR, computeGainDb, sidechainValues } from './sidechain'

describe('compressor settings', () => {
  it('is bypassed but unity when disabled', () => {
    const v = sidechainValues({ ...DEFAULT_COMPRESSOR, enabled: false, ratio: 20, threshold: -40, makeup: 12 })
    expect(v.ratio).toBe(1)
    expect(v.threshold).toBe(0)
    expect(v.makeup).toBe(1)
  })

  it('converts makeup from dB to linear', () => {
    const v = sidechainValues({ ...DEFAULT_COMPRESSOR, enabled: true, makeup: 6 })
    expect(v.makeup).toBeCloseTo(1.995, 3)
    const cut = sidechainValues({ ...DEFAULT_COMPRESSOR, enabled: true, makeup: -6 })
    expect(cut.makeup).toBeCloseTo(0.501, 3)
  })

  it('never lets the ratio drop below 1:1', () => {
    expect(sidechainValues({ ...DEFAULT_COMPRESSOR, enabled: true, ratio: 0.2 }).ratio).toBe(1)
  })

  it('guards attack and release against zero', () => {
    const v = sidechainValues({ ...DEFAULT_COMPRESSOR, enabled: true, attack: 0, release: 0 })
    expect(v.attack).toBeGreaterThan(0)
    expect(v.release).toBeGreaterThan(0)
  })
})

describe('gain computer', () => {
  it('does nothing below the threshold', () => {
    expect(computeGainDb(0.01, -24, 4)).toBe(0)
    expect(computeGainDb(0.05, -24, 4)).toBe(0)
  })

  it('reduces exactly as the ratio says above the threshold', () => {
    // 0.1 = -20 dB, 4:1 above -40 => 20 dB over, 15 dB of reduction
    expect(computeGainDb(0.1, -40, 4)).toBeCloseTo(-15, 6)
    // 0.5 = -6.02 dB, 1.5:1 above -6.02 => no reduction at the knee
    expect(computeGainDb(0.5, -6.0206, 2)).toBeCloseTo(0, 3)
  })

  it('approaches limiting as the ratio grows', () => {
    const soft = computeGainDb(0.9, -30, 2)
    const hard = computeGainDb(0.9, -30, 20)
    expect(hard).toBeLessThan(soft)
    expect(hard).toBeCloseTo(-27.63, 1)
  })

  it('never returns positive gain', () => {
    for (const level of [1e-6, 0.001, 0.2, 1]) {
      expect(computeGainDb(level, -12, 8)).toBeLessThanOrEqual(0)
    }
  })
})
