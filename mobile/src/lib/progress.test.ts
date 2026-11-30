import { describe, expect, it } from 'vitest'
import { etaSeconds, progressPercent } from './progress'

describe('progressPercent', () => {
  it('is 0 while a stage without chunks has not started', () => {
    expect(progressPercent('decode', 0, 0)).toBe(0)
  })

  it('is 100 for a finished non-chunked stage', () => {
    expect(progressPercent('write', 10, 10)).toBe(100)
    expect(progressPercent('model', 1, 1)).toBe(100)
  })

  it('reports the chunk fraction during separation', () => {
    expect(progressPercent('separate', 5, 10)).toBe(50)
    expect(progressPercent('separate', 0, 10)).toBe(0)
    expect(progressPercent('separate', 10, 10)).toBe(100)
  })

  it('never leaves the 0..100 range', () => {
    expect(progressPercent('separate', 0, 0)).toBe(0)
    expect(progressPercent('separate', 12, 10)).toBe(100)
    expect(progressPercent('separate', -1, 10)).toBe(0)
  })
})

describe('etaSeconds', () => {
  it('estimates the remaining time from the average chunk', () => {
    const eta = etaSeconds(60, 5, 10)
    expect(eta).not.toBeNull()
    expect(eta as number).toBeGreaterThanOrEqual(59)
    expect(eta as number).toBeLessThanOrEqual(61)
  })

  it('is null before the first chunk', () => {
    expect(etaSeconds(60, 0, 10)).toBeNull()
  })

  it('is null when there is no chunk total', () => {
    expect(etaSeconds(60, 1, 0)).toBeNull()
  })

  it('is 0 on the last chunk', () => {
    expect(etaSeconds(60, 10, 10)).toBe(0)
  })
})
