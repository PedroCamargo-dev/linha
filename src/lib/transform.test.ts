import { describe, expect, it } from 'vitest'
import { clampPitch, clampStretch, relengthClip } from './transform'

describe('clip relength', () => {
  it('keeps offset and duration when the stretch is unchanged', () => {
    expect(relengthClip({ offset: 2, duration: 5, stretch: 1 }, 1)).toEqual({ offset: 2, duration: 5 })
    expect(relengthClip({ offset: 3, duration: 7.5, stretch: 1.5 }, 1.5)).toEqual({ offset: 3, duration: 7.5 })
  })

  it('scales the timeline length by the new factor', () => {
    expect(relengthClip({ offset: 2, duration: 5, stretch: 1 }, 1.5)).toEqual({ offset: 3, duration: 7.5 })
    expect(relengthClip({ offset: 2, duration: 5, stretch: 1 }, 0.5)).toEqual({ offset: 1, duration: 2.5 })
  })

  it('round-trips through a stretch and back with no drift', () => {
    const start = { offset: 1.234, duration: 4.567, stretch: 1 }
    const big = relengthClip(start, 1.5)
    const back = relengthClip({ ...big, stretch: 1.5 }, 1)
    expect(back.offset).toBeCloseTo(start.offset, 6)
    expect(back.duration).toBeCloseTo(start.duration, 6)
  })

  it('composes two stretches exactly', () => {
    const a = relengthClip({ offset: 1, duration: 4, stretch: 1 }, 1.5)
    const b = relengthClip({ ...a, stretch: 1.5 }, 3)
    const direct = relengthClip({ offset: 1, duration: 4, stretch: 1 }, 3)
    expect(b.offset).toBeCloseTo(direct.offset, 6)
    expect(b.duration).toBeCloseTo(direct.duration, 6)
  })

  it('clamps the parameters to what the backend can render', () => {
    expect(clampPitch(99)).toBe(24)
    expect(clampPitch(-99)).toBe(-24)
    expect(clampPitch(2.4)).toBe(2)
    expect(clampStretch(0.01)).toBe(0.25)
    expect(clampStretch(10)).toBe(4)
  })
})
