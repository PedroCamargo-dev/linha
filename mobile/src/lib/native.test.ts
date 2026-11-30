import { describe, expect, it } from 'vitest'
import {
  formatModelStatus,
  isModelMissing,
  isSeparationCancelled,
  separationErrorText,
} from './native'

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

describe('separationErrorText', () => {
  it('uses the native message', () => {
    expect(separationErrorText(new Error('Modelo ausente'))).toBe('Modelo ausente')
    expect(separationErrorText({ message: 'Memória insuficiente' })).toBe('Memória insuficiente')
  })

  it('falls back to a generic pt-BR message', () => {
    expect(separationErrorText(undefined)).toBe('Falha na separação.')
    expect(separationErrorText({})).toBe('Falha na separação.')
  })
})

describe('isSeparationCancelled', () => {
  it('recognizes the cancelled code and the cancellation message', () => {
    expect(isSeparationCancelled({ code: 'ERR_CANCELLED', message: 'x' })).toBe(true)
    expect(isSeparationCancelled(new Error('Separação cancelada'))).toBe(true)
  })

  it('does not treat other failures as cancellation', () => {
    expect(isSeparationCancelled(new Error('Memória insuficiente'))).toBe(false)
    expect(isSeparationCancelled({ code: 'ERR_MODEL' })).toBe(false)
  })
})

describe('isModelMissing', () => {
  it('recognizes the native ERR_MODEL code', () => {
    expect(isModelMissing({ code: 'ERR_MODEL' })).toBe(true)
  })

  it('does not treat other failures as a missing model', () => {
    expect(isModelMissing({ code: 'ERR_SEPARATION' })).toBe(false)
    expect(isModelMissing(new Error('Modelo pronto'))).toBe(false)
    expect(isModelMissing(undefined)).toBe(false)
  })
})
