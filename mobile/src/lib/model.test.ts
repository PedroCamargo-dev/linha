import { describe, expect, it } from 'vitest'
import { MODEL, formatMB } from './model'

describe('MODEL', () => {
  it('fecha o contrato do htdemucs 6s fp16', () => {
    expect(MODEL.fileName).toBe('htdemucs_6s_fp16weights.onnx')
    expect(MODEL.bytes).toBe(136_428_532)
    expect(MODEL.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(MODEL.sha256).toBe('7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869')
    expect(MODEL.version).toBe('htdemucs_6s-fp16-2026-05')
    expect(MODEL.url).toContain('StemSplitio/htdemucs-6s-onnx')
    expect(MODEL.url).toContain('htdemucs_6s_fp16weights.onnx')
  })
})

describe('formatMB', () => {
  it('formata em MB decimais, uma casa, vírgula pt-BR', () => {
    expect(formatMB(MODEL.bytes)).toBe('136,4 MB')
    expect(formatMB(0)).toBe('0,0 MB')
    expect(formatMB(1_500_000)).toBe('1,5 MB')
  })
})
