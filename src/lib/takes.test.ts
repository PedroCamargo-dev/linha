import { describe, expect, it } from 'vitest'
import type { Clip, Track } from '../types'
import { slicesFor } from './takes'

const clip = (patch: Partial<Clip>): Clip => ({
  id: 'c',
  bufferId: 'b',
  name: 'take',
  start: 0,
  offset: 0,
  duration: 4,
  take: 1,
  ...patch,
})

const track = (clips: Clip[], comp?: Track['comp']): Track => ({
  id: 't',
  name: 'trk',
  color: 0,
  volume: 1,
  pan: 0,
  mute: false,
  solo: false,
  armed: false,
  kind: 'instrument',
  source: 'x',
  clips,
  comp,
})

describe('take and comp slicing', () => {
  it('leaves a single clip untouched', () => {
    const s = slicesFor(track([clip({})]))
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ from: 0, to: 4, compStart: false, compEnd: false })
  })

  it('mutes stacked takes below the highest one', () => {
    const s = slicesFor(track([clip({ id: 'a', take: 1 }), clip({ id: 'b', take: 2 })]))
    expect(s.map((x) => x.clip.id)).toEqual(['b'])
  })

  it('lets clips that do not share the span play together', () => {
    const s = slicesFor(
      track([
        clip({ id: 'audio', start: 0, duration: 4, take: 1 }),
        clip({ id: 'midi', start: 0, duration: 4, take: 1, kind: 'midi' }),
      ]),
    )
    expect(s.map((x) => x.clip.id).sort()).toEqual(['audio', 'midi'])
  })

  it('gives the comped region to the named take and bleeds the join', () => {
    const s = slicesFor(
      track(
        [clip({ id: 'a', take: 1 }), clip({ id: 'b', take: 2 })],
        [{ id: 'r', from: 1, to: 2, clipId: 'a' }],
      ),
    )
    const a = s.find((x) => x.clip.id === 'a')
    const b = s.find((x) => x.clip.id === 'b')
    expect(a).toBeDefined()
    expect(b).toBeDefined()
    // promoted take starts 10 ms early and ends 10 ms late
    expect(a!.from).toBeCloseTo(1 - 0.01, 6)
    expect(a!.to).toBeCloseTo(2 + 0.01, 6)
    expect(a!.compStart).toBe(true)
    // the higher take comes back outside the region, with a crossfade at the join
    const pieces = s.filter((x) => x.clip.id === 'b')
    expect(pieces).toHaveLength(2)
    expect(pieces[0].to).toBeCloseTo(1.01, 6)
    expect(pieces[1].from).toBeCloseTo(1.99, 6)
  })

  it('does not shadow a lower take that only overlaps partially', () => {
    const s = slicesFor(
      track([
        clip({ id: 'a', start: 0, duration: 2, take: 1 }),
        clip({ id: 'b', start: 1, duration: 3, take: 2 }),
      ]),
    )
    // b covers a from 1 s on, but a still owns 0–1 s
    expect(s.filter((x) => x.clip.id === 'a')).toHaveLength(1)
    expect(s.find((x) => x.clip.id === 'a')!.to).toBeCloseTo(1.01, 6)
    const b = s.filter((x) => x.clip.id === 'b')
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ from: 1, compStart: false })
  })
})
