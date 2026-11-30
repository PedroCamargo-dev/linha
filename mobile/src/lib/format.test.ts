import { describe, expect, it } from 'vitest'
import { formatBytes } from './format'

describe('formatBytes', () => {
  it('formats zero as 0 B', () => {
    expect(formatBytes(0)).toBe('0 B')
  })

  it('uses decimal units with one decimal in pt-BR', () => {
    expect(formatBytes(136_428_532)).toBe('136,4 MB')
    expect(formatBytes(1_500)).toBe('1,5 kB')
    expect(formatBytes(2_000_000_000)).toBe('2,0 GB')
  })

  it('promotes a value that would round to 1000 of a unit', () => {
    expect(formatBytes(999_950)).toBe('1,0 MB')
  })

  it('keeps whole bytes without a decimal', () => {
    expect(formatBytes(999)).toBe('999 B')
  })

  it('never returns a negative or non-finite size', () => {
    expect(formatBytes(-10)).toBe('0 B')
    expect(formatBytes(Number.NaN)).toBe('0 B')
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('0 B')
  })
})
