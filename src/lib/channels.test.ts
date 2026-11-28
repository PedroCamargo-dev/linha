import { describe, expect, it } from 'vitest'
import {
  channelGroups,
  clipChannelOf,
  layoutName,
  layoutOf,
  pairCount,
  panForPair,
  sendPairOf,
} from './channels'

describe('channel layouts', () => {
  it('snaps to the supported layouts', () => {
    expect(layoutOf(1)).toBe(1)
    expect(layoutOf(3)).toBe(2)
    expect(layoutOf(4)).toBe(4)
    expect(layoutOf(5)).toBe(4)
    expect(layoutOf(6)).toBe(6)
    expect(layoutOf(undefined)).toBe(2)
  })

  it('counts stereo pairs', () => {
    expect(pairCount(1)).toBe(0)
    expect(pairCount(2)).toBe(1)
    expect(pairCount(4)).toBe(2)
    expect(pairCount(6)).toBe(3)
  })

  it('reads a pan per pair with a safe fallback', () => {
    expect(panForPair(undefined, 0, 0.3)).toBe(0.3)
    expect(panForPair(undefined, 1, 0.3)).toBe(0)
    expect(panForPair([0.1, -0.6], 1, 0)).toBe(-0.6)
    expect(panForPair([2, -3], 0, 0)).toBe(1)
    expect(panForPair([2, -3], 1, 0)).toBe(-1)
  })

  it('places a clip on its own channel, clamped to the layout', () => {
    expect(clipChannelOf({}, 4)).toBe(0)
    expect(clipChannelOf({ channel: 2 }, 4)).toBe(2)
    expect(clipChannelOf({ channel: 9 }, 4)).toBe(3)
    expect(clipChannelOf({ channel: -1 }, 4)).toBe(0)
  })

  it('names the layouts', () => {
    expect(layoutName(1)).toBe('mono')
    expect(layoutName(2)).toBe('estéreo')
    expect(layoutName(4)).toContain('4.0')
    expect(layoutName(6)).toContain('5.1')
  })
})

describe('send pairs', () => {
  it('defaults to the front pair', () => {
    expect(sendPairOf(undefined, 4)).toBe(0)
    expect(sendPairOf(0, 4)).toBe(0)
  })

  it('lands on the rear pair of a 4.0 destination', () => {
    expect(sendPairOf(1, 4)).toBe(1)
  })

  it('clamps past the last pair', () => {
    expect(sendPairOf(5, 4)).toBe(1)
    expect(sendPairOf(9, 2)).toBe(0)
    expect(sendPairOf(-2, 4)).toBe(0)
  })

  it('allows a third pair on 6 channels', () => {
    expect(sendPairOf(2, 6)).toBe(2)
    expect(sendPairOf(3, 6)).toBe(2)
  })
})

describe('channel groups (5.1)', () => {
  it('treats 5.1 as L/R pair, centre, LFE and surround pair', () => {
    expect(channelGroups(6, undefined, 0)).toEqual([
      { kind: 'stereo', channels: [0, 1], pan: 0 },
      { kind: 'mono', channels: [2] },
      { kind: 'mono', channels: [3] },
      { kind: 'stereo', channels: [4, 5], pan: 0 },
    ])
  })

  it('gives centre and LFE their own channels, never a shared panner', () => {
    const groups = channelGroups(6, undefined, 0)
    const stereo = groups.filter((g) => g.kind === 'stereo')
    expect(stereo).toHaveLength(2)
    expect(stereo.map((g) => (g.kind === 'stereo' ? g.channels : null))).toEqual([
      [0, 1],
      [4, 5],
    ])
  })

  it('pans front and surround separately', () => {
    const groups = channelGroups(6, [0.3, -0.7], 0)
    expect(groups[0]).toMatchObject({ kind: 'stereo', pan: 0.3 })
    expect(groups[3]).toMatchObject({ kind: 'stereo', pan: -0.7 })
  })

  it('handles stereo and quad', () => {
    expect(channelGroups(2, undefined, 0.2)).toEqual([{ kind: 'stereo', channels: [0, 1], pan: 0.2 }])
    expect(channelGroups(4, undefined, 0)).toEqual([
      { kind: 'stereo', channels: [0, 1], pan: 0 },
      { kind: 'stereo', channels: [2, 3], pan: 0 },
    ])
    expect(channelGroups(1, undefined, 0)).toEqual([{ kind: 'mono', channels: [0] }])
  })
})
