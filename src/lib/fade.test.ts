import { describe, expect, it } from 'vitest'
import type { Clip } from '../types'
import { DECLICK, fadeGainAt, fadeLengths } from './fade'
import { XFADE } from './takes'

const clip = (patch: Partial<Clip>): Clip => ({
  id: 'c',
  bufferId: 'b',
  name: 'x',
  start: 0,
  offset: 0,
  duration: 4,
  take: 1,
  ...patch,
})

describe('clip fades', () => {
  it('falls back to a 4 ms de-click on a plain cut', () => {
    expect(fadeLengths(clip({}))).toEqual({ fadeIn: DECLICK, fadeOut: DECLICK })
  })

  it('opens the seam to the comp crossfade', () => {
    expect(fadeLengths(clip({}), { compStart: true, compEnd: true })).toEqual({
      fadeIn: XFADE,
      fadeOut: XFADE,
    })
  })

  it('prefers the explicit fade on the clip', () => {
    expect(fadeLengths(clip({ fadeIn: 0.2, fadeOut: 0.7 }))).toEqual({ fadeIn: 0.2, fadeOut: 0.7 })
  })

  it('never lets a fade exceed half the clip', () => {
    expect(fadeLengths(clip({ duration: 1, fadeIn: 9, fadeOut: 9 }))).toEqual({
      fadeIn: 0.5,
      fadeOut: 0.5,
    })
  })

  it('ramps in linearly, reaches 1, holds, then ramps out', () => {
    const c = clip({ duration: 2, fadeIn: 0.2, fadeOut: 0.4 })
    expect(fadeGainAt(c, 0)).toBe(0)
    expect(fadeGainAt(c, 0.05)).toBeCloseTo(0.25, 6)
    expect(fadeGainAt(c, 0.1)).toBeCloseTo(0.5, 6)
    expect(fadeGainAt(c, 0.15)).toBeCloseTo(0.75, 6)
    expect(fadeGainAt(c, 0.2)).toBeCloseTo(1, 6)
    expect(fadeGainAt(c, 1.0)).toBe(1)
    expect(fadeGainAt(c, 1.6)).toBeCloseTo(1, 6)
    // halfway into the 0.4 s fade out
    expect(fadeGainAt(c, 1.8)).toBeCloseTo(0.5, 6)
    expect(fadeGainAt(c, 2)).toBeCloseTo(0, 6)
  })

  it('scales with the requested time: 50% and 200%', () => {
    const half = clip({ duration: 2, fadeIn: 0.1 })
    expect(fadeGainAt(half, 0.05)).toBeCloseTo(0.5, 6)
    const double = clip({ duration: 2, fadeIn: 0.4 })
    expect(fadeGainAt(double, 0.05)).toBeCloseTo(0.125, 6)
    expect(fadeGainAt(double, 0.2)).toBeCloseTo(0.5, 6)
  })

  it('never goes negative or above one', () => {
    const c = clip({ duration: 1, fadeIn: 0.5, fadeOut: 0.5 })
    for (const t of [-1, 0, 0.25, 0.5, 0.75, 1, 2]) {
      const g = fadeGainAt(c, t)
      expect(g).toBeGreaterThanOrEqual(0)
      expect(g).toBeLessThanOrEqual(1)
    }
  })
})
