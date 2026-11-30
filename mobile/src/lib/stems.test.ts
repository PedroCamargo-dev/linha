import { describe, expect, it } from 'vitest'
import { STEM_COLOR, STEM_LABEL, STEM_UI_ORDER, isStem } from './stems'

describe('STEM_UI_ORDER', () => {
  it('lists the six stems in UI order', () => {
    expect(STEM_UI_ORDER).toEqual(['vocals', 'drums', 'bass', 'other', 'piano', 'guitar'])
  })
})

describe('STEM_LABEL', () => {
  it('uses the exact Portuguese labels', () => {
    expect(STEM_LABEL).toEqual({
      vocals: 'Vocal',
      drums: 'Bateria',
      bass: 'Baixo',
      other: 'Outros',
      piano: 'Piano',
      guitar: 'Guitarra',
    })
  })

  it('labels every stem in the UI order', () => {
    expect(STEM_UI_ORDER.map((stem) => STEM_LABEL[stem])).toEqual([
      'Vocal',
      'Bateria',
      'Baixo',
      'Outros',
      'Piano',
      'Guitarra',
    ])
  })
})

describe('STEM_COLOR', () => {
  it('maps stems to chalk sticks var(--c1)..var(--c6) in UI order', () => {
    expect(STEM_UI_ORDER.map((stem) => STEM_COLOR[stem])).toEqual([
      'var(--c1)',
      'var(--c2)',
      'var(--c3)',
      'var(--c4)',
      'var(--c5)',
      'var(--c6)',
    ])
  })
})

describe('isStem', () => {
  it('accepts every stem', () => {
    for (const stem of STEM_UI_ORDER) {
      expect(isStem(stem)).toBe(true)
    }
  })

  it('rejects unknown strings', () => {
    expect(isStem('Vocal')).toBe(false)
    expect(isStem('vocal')).toBe(false)
    expect(isStem('kick')).toBe(false)
    expect(isStem('')).toBe(false)
    expect(isStem(' vocals')).toBe(false)
  })
})
