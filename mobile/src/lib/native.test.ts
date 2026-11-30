import { describe, expect, it } from 'vitest'
import { formatModelStatus } from './native'

const VERSION = 'htdemucs_6s-fp16-2026-05'

describe('formatModelStatus', () => {
  it('returns "Modelo pronto" when the model is present', () => {
    expect(formatModelStatus({ present: true, bytes: 136_428_532, version: VERSION })).toBe('Modelo pronto')
  })

  it('returns "Modelo ainda não baixado" when the model is not present', () => {
    expect(formatModelStatus({ present: false, bytes: 0, version: VERSION })).toBe('Modelo ainda não baixado')
  })

  it('treats a partial file as not downloaded', () => {
    expect(formatModelStatus({ present: false, bytes: 1024, version: VERSION })).toBe('Modelo ainda não baixado')
  })
})
