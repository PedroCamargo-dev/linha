import { describe, expect, it } from 'vitest'
import { DRIFT_THRESHOLD_SEC, needsDriftCorrection } from './playback'

// Só a regra pura de correção de deriva é testável no Node; o resto do player
// (elementos de mídia, Web Audio) é verificado no emulador.

describe('needsDriftCorrection', () => {
  it('ignores a 20 ms drift, below the default 30 ms threshold', () => {
    expect(needsDriftCorrection(12.34, 12.36)).toBe(false)
  })

  it('flags a 50 ms drift for correction', () => {
    expect(needsDriftCorrection(12.34, 12.39)).toBe(true)
  })

  it('is symmetric: a stem ahead of the clock also drifts', () => {
    expect(needsDriftCorrection(12.39, 12.34)).toBe(true)
  })

  it('accepts a custom threshold', () => {
    expect(needsDriftCorrection(1, 1.02, 0.01)).toBe(true)
  })

  it('never corrects on missing metadata', () => {
    expect(needsDriftCorrection(Number.NaN, 1)).toBe(false)
    expect(needsDriftCorrection(1, Number.NaN)).toBe(false)
  })

  it('uses a 30 ms default threshold', () => {
    expect(DRIFT_THRESHOLD_SEC).toBe(0.03)
  })
})
