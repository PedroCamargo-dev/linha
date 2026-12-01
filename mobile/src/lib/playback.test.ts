import { describe, expect, it } from 'vitest'
import {
  DRIFT_THRESHOLD_SEC,
  formatClock,
  needsDriftCorrection,
  rulerTicks,
} from './playback'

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

describe('rulerTicks', () => {
  it('puts six even marks on a 10 s clip', () => {
    expect(rulerTicks(10)).toEqual([0, 2, 4, 6, 8, 10])
  })

  it('puts five marks on a 60 s clip', () => {
    expect(rulerTicks(60)).toEqual([0, 15, 30, 45, 60])
  })

  it('keeps 4–6 marks across common durations', () => {
    for (const duration of [4, 7, 30, 45, 120, 300]) {
      const ticks = rulerTicks(duration)
      expect(ticks.length).toBeGreaterThanOrEqual(4)
      expect(ticks.length).toBeLessThanOrEqual(6)
      expect(ticks[0]).toBe(0)
      expect(ticks[ticks.length - 1]).toBe(duration)
    }
  })

  it('normalizes missing duration to a single 0 mark', () => {
    expect(rulerTicks(0)).toEqual([0])
    expect(rulerTicks(Number.NaN)).toEqual([0])
  })
})

describe('formatClock', () => {
  it('renders m:ss with tabular seconds', () => {
    expect(formatClock(6.9)).toBe('0:06')
    expect(formatClock(75)).toBe('1:15')
    expect(formatClock(0)).toBe('0:00')
  })
})
