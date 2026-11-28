import { describe, expect, it } from 'vitest'
import { detectTempoFromSamples, tempoIsTrustworthy } from './beatDetect'

const SR = 44100

/** a kick-ish click at every beat, accented on the first of each bar */
function clickTrack(bpm: number, seconds: number, offset = 0, sr = SR): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * sr))
  const beat = 60 / bpm
  for (let k = 0; ; k++) {
    const t = offset + k * beat
    if (t >= seconds) break
    const start = Math.round(t * sr)
    const len = Math.min(Math.round(0.03 * sr), out.length - start)
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (sr * 0.008))
      const accent = k % 4 === 0 ? 1 : 0.65
      out[start + i] += Math.sin((2 * Math.PI * 80 * i) / sr) * env * accent
    }
  }
  return out
}

describe('detectTempoFromSamples', () => {
  it('acha 100 BPM numa batida começando em zero', () => {
    const guess = detectTempoFromSamples(clickTrack(100, 20), SR)

    expect(guess.bpm).toBeGreaterThan(99)
    expect(guess.bpm).toBeLessThan(101)
    expect(guess.firstBeat).toBeLessThan(0.04)
    expect(guess.confidence).toBeGreaterThan(0.2)
  })

  it('acha a fase quando a música começa com uma anacruse', () => {
    const guess = detectTempoFromSamples(clickTrack(100, 20, 0.25), SR)

    expect(guess.bpm).toBeGreaterThan(99)
    expect(guess.bpm).toBeLessThan(101)
    expect(guess.firstBeat).toBeGreaterThan(0.22)
    expect(guess.firstBeat).toBeLessThan(0.28)
  })

  it('acha 128 BPM sem confundir com o dobro', () => {
    const guess = detectTempoFromSamples(clickTrack(128, 20), SR)

    expect(guess.bpm).toBeGreaterThan(127)
    expect(guess.bpm).toBeLessThan(129)
  })

  it('acha 140 BPM mesmo com contratempos', () => {
    const samples = clickTrack(140, 20)
    const beat = 60 / 140
    // hi-hat no contratempo (ruído determinístico)
    for (let k = 0; ; k++) {
      const t = (k + 0.5) * beat
      if (t >= 20) break
      const start = Math.round(t * SR)
      for (let i = 0; i < Math.round(0.01 * SR); i++) {
        const noise = Math.sin((start + i) * 12.9898) * 43758.5453
        samples[start + i] += (noise - Math.floor(noise) - 0.5) * 0.16 * Math.exp(-i / (SR * 0.003))
      }
    }

    const guess = detectTempoFromSamples(samples, SR)
    expect(guess.bpm).toBeGreaterThan(139)
    expect(guess.bpm).toBeLessThan(141)
  })

  it('não inventa andamento em silêncio', () => {
    const guess = detectTempoFromSamples(new Float32Array(SR * 10), SR)

    expect(Number.isFinite(guess.bpm)).toBe(true)
    expect(guess.bpm).toBeGreaterThan(0)
    expect(guess.confidence).toBeLessThan(0.2)
  })
})

describe('tempoIsTrustworthy', () => {
  it('aceita um andamento com 80% de confiança ou mais', () => {
    expect(tempoIsTrustworthy({ bpm: 128, firstBeat: 0.2, confidence: 0.8 })).toBe(true)
    expect(tempoIsTrustworthy({ bpm: 97.5, firstBeat: 1.1, confidence: 0.93 })).toBe(true)
  })

  it('recusa abaixo de 80%', () => {
    expect(tempoIsTrustworthy({ bpm: 128, firstBeat: 0.2, confidence: 0.79 })).toBe(false)
    expect(tempoIsTrustworthy({ bpm: 69.3, firstBeat: 0.2, confidence: 0.1 })).toBe(false)
    expect(tempoIsTrustworthy({ bpm: 128, firstBeat: 0, confidence: 0.5 })).toBe(false)
  })

  it('recusa valores fora da faixa editável, mesmo com confiança alta', () => {
    expect(tempoIsTrustworthy({ bpm: 29, firstBeat: 0, confidence: 1 })).toBe(false)
    expect(tempoIsTrustworthy({ bpm: 301, firstBeat: 0, confidence: 1 })).toBe(false)
    expect(tempoIsTrustworthy({ bpm: NaN, firstBeat: 0, confidence: 1 })).toBe(false)
  })

  it('confia na detecção real do clique sintético', () => {
    expect(tempoIsTrustworthy(detectTempoFromSamples(clickTrack(128, 20), SR))).toBe(true)
  })
})
