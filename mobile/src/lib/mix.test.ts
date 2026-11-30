import { describe, expect, it } from 'vitest'
import { effectiveGain, resolveMix } from './mix'
import type { StemState } from './mix'

function state(overrides: Partial<StemState> & Pick<StemState, 'stem'>): StemState {
  return { volume: 1, mute: false, solo: false, pan: 0, ...overrides }
}

describe('effectiveGain', () => {
  it('passes the volume when nothing is muted or soloed', () => {
    expect(effectiveGain({ volume: 0.8, mute: false, solo: false }, false)).toBe(0.8)
  })

  it('returns zero for a muted stem', () => {
    expect(effectiveGain({ volume: 0.8, mute: true, solo: false }, false)).toBe(0)
    expect(effectiveGain({ volume: 0.8, mute: true, solo: true }, true)).toBe(0)
  })

  it('keeps a soloed stem audible alongside another solo', () => {
    expect(effectiveGain({ volume: 0.8, mute: false, solo: true }, true)).toBe(0.8)
  })

  it('silences every stem that is not soloed when any solo is active', () => {
    expect(effectiveGain({ volume: 0.8, mute: false, solo: false }, true)).toBe(0)
  })
})

describe('resolveMix', () => {
  it('passes volume and pan through when there is no solo', () => {
    const mix = resolveMix([
      state({ stem: 'vocals', volume: 0.8, pan: 0.3 }),
      state({ stem: 'drums', volume: 0.5, pan: -0.4 }),
    ])

    expect(mix.vocals).toEqual({ gain: 0.8, pan: 0.3 })
    expect(mix.drums).toEqual({ gain: 0.5, pan: -0.4 })
  })

  it('applies mute and solo with the effective gain rule', () => {
    const mix = resolveMix([
      state({ stem: 'vocals', volume: 0.8, solo: true, pan: 0.3 }),
      state({ stem: 'drums', volume: 0.5, pan: -0.4 }),
      state({ stem: 'bass', volume: 0.7, mute: true }),
    ])

    expect(mix.vocals).toEqual({ gain: 0.8, pan: 0.3 })
    expect(mix.drums).toEqual({ gain: 0, pan: -0.4 })
    expect(mix.bass).toEqual({ gain: 0, pan: 0 })
  })

  it('keeps every stem audible with no solos and no mutes', () => {
    const mix = resolveMix([
      state({ stem: 'vocals', volume: 0.8 }),
      state({ stem: 'guitar', volume: 0.6, pan: 1 }),
    ])

    expect(mix.vocals.gain).toBe(0.8)
    expect(mix.guitar.gain).toBe(0.6)
    expect(mix.guitar.pan).toBe(1)
  })
})
