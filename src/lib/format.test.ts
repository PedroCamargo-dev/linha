import { describe, expect, it } from 'vitest'
import { barsBeats, clamp, fmtDb, fmtPan, fmtShort, fmtTime } from './format'

describe('tempo', () => {
  it('formata minutos, segundos e centésimos', () => {
    expect(fmtTime(0)).toBe('00:00.00')
    expect(fmtTime(134.08)).toBe('02:14.08')
    expect(fmtTime(59.999)).toBe('00:59.99')
  })

  it('formata curto sem centésimos', () => {
    expect(fmtShort(9.7)).toBe('0:09')
    expect(fmtShort(125)).toBe('2:05')
  })

  it('converte segundos em compasso.batida.tick', () => {
    const bpm = 128
    expect(barsBeats(0, bpm, 4)).toBe('1.1.1')
    // uma batida a 128 BPM = 0.46875 s
    expect(barsBeats(60 / bpm, bpm, 4)).toBe('1.2.1')
    expect(barsBeats((60 / bpm) * 4, bpm, 4)).toBe('2.1.1')
  })

  it('nunca mostra tempo negativo', () => {
    expect(fmtTime(-3)).toBe('00:00.00')
  })
})

describe('ganho', () => {
  it('converte ganho linear em dB com sinal tipográfico', () => {
    expect(fmtDb(1)).toBe('0.0')
    expect(fmtDb(0.5)).toBe('−6.0')
    expect(fmtDb(2)).toBe('+6.0')
    expect(fmtDb(0)).toBe('−∞')
  })

  it('resume panorama', () => {
    expect(fmtPan(0)).toBe('C')
    expect(fmtPan(-0.5)).toBe('L50')
    expect(fmtPan(0.35)).toBe('R35')
  })
})

describe('clamp', () => {
  it('prende o valor na faixa', () => {
    expect(clamp(-5, 0, 10)).toBe(0)
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(50, 0, 10)).toBe(10)
  })
})
