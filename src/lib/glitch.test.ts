import { describe, expect, it } from 'vitest'
import { GlitchMonitor } from './glitch'

const sample = (atMs: number, ctxTime: number) => ({ atMs, ctxTime })

describe('dropout monitor', () => {
  it('stays quiet when the audio clock follows wall time', () => {
    const m = new GlitchMonitor()
    for (let i = 0; i <= 20; i++) m.push(sample(i * 250, i * 0.25))
    expect(m.report(5000)).toMatchObject({ glitches: 0, seconds: 5 })
  })

  it('counts a slip of the audio clock as a glitch', () => {
    const m = new GlitchMonitor()
    m.push(sample(0, 0))
    m.push(sample(250, 0.25))
    m.push(sample(500, 0.35)) // only 100 ms of audio in 250 ms of wall time
    m.push(sample(750, 0.45))
    const r = m.report(750)
    expect(r.glitches).toBe(2)
    expect(r.maxLagMs).toBeGreaterThan(100)
  })

  it('ignores jitter below the tolerance', () => {
    const m = new GlitchMonitor(25)
    m.push(sample(0, 0))
    m.push(sample(250, 0.24)) // 10 ms late
    expect(m.report(250).glitches).toBe(0)
  })

  it('reports a rate per minute and resets', () => {
    const m = new GlitchMonitor()
    m.push(sample(0, 0))
    m.push(sample(1000, 0.5))
    const r = m.report(1000)
    expect(r.glitches).toBe(1)
    expect(r.perMinute).toBe(60)
    m.reset()
    expect(m.report(2000)).toMatchObject({ glitches: 0, maxLagMs: 0 })
  })

  it('is silent before two samples arrive', () => {
    const m = new GlitchMonitor()
    m.push(sample(0, 0))
    expect(m.report(500).glitches).toBe(0)
  })
})
