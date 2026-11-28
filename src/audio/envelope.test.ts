import { describe, expect, it } from 'vitest'
import { envelopeValueAt } from './engine'

const p = (time: number, value: number, curve: 'linear' | 'hold' = 'linear') => ({ time, value, curve })

describe('leitura do envelope', () => {
  it('usa o primeiro ponto antes do início', () => {
    expect(envelopeValueAt([p(1, 0.5), p(3, 1)], 0)).toBe(0.5)
  })

  it('usa o último ponto depois do fim', () => {
    expect(envelopeValueAt([p(1, 0.5), p(3, 1)], 10)).toBe(1)
  })

  it('interpola linearmente no meio', () => {
    expect(envelopeValueAt([p(0, 0), p(10, 1)], 5)).toBeCloseTo(0.5, 6)
  })

  it('segura o valor anterior quando o ponto é hold', () => {
    expect(envelopeValueAt([p(0, 0.2), p(10, 1, 'hold')], 5)).toBe(0.2)
  })

  it('não depende da ordem dos pontos', () => {
    expect(envelopeValueAt([p(10, 1), p(0, 0)], 5)).toBeCloseTo(0.5, 6)
  })

  it('aguenta pontos no mesmo instante', () => {
    expect(envelopeValueAt([p(2, 0.1), p(2, 0.9)], 2)).toBe(0.9)
  })

  it('devolve 0 com envelope vazio', () => {
    expect(envelopeValueAt([], 5)).toBe(0)
  })
})
