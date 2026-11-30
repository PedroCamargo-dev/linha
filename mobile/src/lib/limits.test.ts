import { describe, expect, it } from 'vitest'
import { MAX_DURATION_SEC, canImport, requiredBytes, spaceShortfall } from './limits'

// Constantes espelhadas da política de importação (Kotlin é a autoridade; ver brief Task 3).
// 1 MB = 1.000.000 bytes (decimal). Faixa de trabalho 85e6 bytes/min + 200e6 base + modelo 136.428.532.
const BYTES_PER_MIN = 85_000_000
const BASE_BYTES = 200_000_000
const MODEL_BYTES = 136_428_532

describe('MAX_DURATION_SEC', () => {
  it('is 600 seconds (10 minutes)', () => {
    expect(MAX_DURATION_SEC).toBe(600)
  })
})

describe('requiredBytes', () => {
  it('sums working bytes at 85 MB/min + 200 MB base', () => {
    // 180 s = 3 min → 3 * 85 MB + 200 MB = 455 MB
    expect(requiredBytes(180, true)).toBe(455_000_000)
    // 60 s = 1 min → 85 MB + 200 MB = 285 MB
    expect(requiredBytes(60, true)).toBe(285_000_000)
    // sem duração → só o base
    expect(requiredBytes(0, true)).toBe(BASE_BYTES)
  })

  it('adds 136.428.532 bytes for the model when hasModel is false', () => {
    expect(requiredBytes(180, false)).toBe(455_000_000 + MODEL_BYTES)
  })

  it('matches requiredBytes(600, false) === 600/60*85e6 + 200e6 + 136428532 within 1 byte', () => {
    const expected = (600 / 60) * 85e6 + 200e6 + 136428532
    expect(Math.abs(requiredBytes(600, false) - expected)).toBeLessThanOrEqual(1)
    // valor exato: 850 MB + 200 MB + 136.428.532 = 1.186.428.532
    expect(requiredBytes(600, false)).toBe(1_186_428_532)
  })

  it('scales linearly with duration in minutes', () => {
    expect(requiredBytes(120, true)).toBe(2 * BYTES_PER_MIN + BASE_BYTES)
    expect(requiredBytes(600, true)).toBe(10 * BYTES_PER_MIN + BASE_BYTES)
  })
})

describe('spaceShortfall', () => {
  it('returns 0 when free space covers the requirement', () => {
    expect(spaceShortfall(180, 455_000_000, true)).toBe(0)
    expect(spaceShortfall(180, 10e9, true)).toBe(0)
  })

  it('returns the missing bytes when the device is short', () => {
    expect(spaceShortfall(180, 400_000_000, true)).toBe(55_000_000)
    expect(spaceShortfall(60, 0, true)).toBe(285_000_000)
  })

  it('counts the model when it is not downloaded yet', () => {
    expect(spaceShortfall(60, 0, false)).toBe(285_000_000 + 136_428_532)
  })
})

describe('canImport', () => {
  it('rejects duration above 600 s with reason "duration"', () => {
    expect(canImport(601, 10e9, true)).toEqual({ ok: false, reason: 'duration' })
  })

  it('rejects non-positive duration with reason "duration"', () => {
    expect(canImport(0, 10e9, true)).toEqual({ ok: false, reason: 'duration' })
    expect(canImport(0, 10e9, false)).toEqual({ ok: false, reason: 'duration' })
    expect(canImport(-5, 10e9, true)).toEqual({ ok: false, reason: 'duration' })
  })

  it('rejects insufficient free space with reason "space"', () => {
    // 3 min → 455 MB necessários; 400 MB livres
    expect(canImport(180, 400e6, true)).toEqual({ ok: false, reason: 'space' })
  })

  it('accepts when free bytes cover requiredBytes', () => {
    // 3 min → 455 MB necessários; 500 MB livres
    expect(canImport(180, 500e6, true)).toEqual({ ok: true })
  })

  it('accepts exactly at the space boundary', () => {
    expect(canImport(180, 455_000_000, true)).toEqual({ ok: true })
    expect(canImport(180, 455_000_000 - 1, true)).toEqual({ ok: false, reason: 'space' })
  })

  it('accepts exactly at the duration boundary of 600 s', () => {
    expect(canImport(600, 10e9, true).ok).toBe(true)
  })

  it('counts model bytes against free space when hasModel is false', () => {
    const durationSec = 60
    const neededWithModel = requiredBytes(durationSec, true)
    // espaço suficiente só sem contar o modelo; com modelo a baixar, não
    expect(canImport(durationSec, neededWithModel + 1, true).ok).toBe(true)
    expect(canImport(durationSec, neededWithModel + 1, false)).toEqual({ ok: false, reason: 'space' })
    expect(canImport(durationSec, neededWithModel + MODEL_BYTES, false).ok).toBe(true)
  })

  it('reports duration before space when both fail', () => {
    expect(canImport(601, 0, true)).toEqual({ ok: false, reason: 'duration' })
    expect(canImport(0, 0, true)).toEqual({ ok: false, reason: 'duration' })
  })
})
