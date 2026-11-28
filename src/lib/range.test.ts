import { describe, expect, it } from 'vitest'
import { exportRangeOf, rangeSeconds } from './range'

const project = {
  loop: { enabled: true, start: 2, end: 4 },
  punch: { enabled: true, in: 5, out: 6 },
}

describe('export range', () => {
  it('uses the loop when asked and it is on', () => {
    expect(exportRangeOf(project, 'loop')).toEqual({ from: 2, to: 4 })
  })

  it('uses the punch window when asked', () => {
    expect(exportRangeOf(project, 'punch')).toEqual({ from: 5, to: 6 })
  })

  it('is undefined for the whole song', () => {
    expect(exportRangeOf(project, 'all')).toBeUndefined()
  })

  it('falls back to the whole song when the range is off or empty', () => {
    expect(exportRangeOf({ ...project, loop: { enabled: false, start: 2, end: 4 } }, 'loop')).toBeUndefined()
    expect(exportRangeOf({ ...project, loop: { enabled: true, start: 4, end: 4 } }, 'loop')).toBeUndefined()
    expect(exportRangeOf({ ...project, punch: { enabled: true, in: 6, out: 5 } }, 'punch')).toBeUndefined()
  })

  it('computes the rendered length', () => {
    expect(rangeSeconds({ from: 2, to: 4 }, 15)).toBe(2)
    expect(rangeSeconds(undefined, 15)).toBe(15)
    expect(rangeSeconds({ from: 3, to: 3 }, 15)).toBe(0)
  })
})
