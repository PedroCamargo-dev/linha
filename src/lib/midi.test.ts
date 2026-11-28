import { describe, expect, it } from 'vitest'
import type { MidiNote } from '../types'
import {
  DEFAULT_VELOCITY,
  ccCutoff,
  ccGainAt,
  ccGainCurve,
  ccValueAt,
  clampPitch,
  isBlack,
  midiToFreq,
  moveNote,
  notesInWindow,
  pitchName,
  quantizeNotes,
  snapTime,
} from './midi'

const lane = (controller: 1 | 7 | 11, points: Array<[number, number]>) => ({
  controller,
  points: points.map(([time, value], i) => ({ id: `${controller}-${i}`, time, value })),
})

const note = (patch: Partial<MidiNote> = {}): MidiNote => ({
  id: 'n1',
  pitch: 60,
  start: 0,
  duration: 0.5,
  velocity: DEFAULT_VELOCITY,
  ...patch,
})

describe('midi helpers', () => {
  it('tunes A4 to 440 and C4 to ~261.63', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 6)
    expect(midiToFreq(60)).toBeCloseTo(261.6256, 3)
  })

  it('names pitches the way the piano roll labels them', () => {
    expect(pitchName(60)).toBe('C4')
    expect(pitchName(61)).toBe('C#4')
    expect(pitchName(21)).toBe('A0')
    expect(pitchName(108)).toBe('C8')
  })

  it('knows the black keys', () => {
    expect(isBlack(61)).toBe(true)
    expect(isBlack(60)).toBe(false)
    expect(isBlack(66)).toBe(true)
  })

  it('clamps pitches to the 88-key range', () => {
    expect(clampPitch(0)).toBe(21)
    expect(clampPitch(200)).toBe(108)
    expect(clampPitch(60.4)).toBe(60)
  })

  it('snaps to the nearest step', () => {
    expect(snapTime(0.49, 0.5)).toBe(0.5)
    expect(snapTime(0.24, 0.5)).toBe(0)
    expect(snapTime(1.26, 0.5)).toBe(1.5)
    expect(snapTime(-1, 0.5)).toBe(0)
    expect(snapTime(3.3, 0)).toBe(3.3)
  })

  it('quantizes an off-grid note onto the beat', () => {
    const notes = [note({ start: 0.53 }), note({ id: 'n2', start: 1.1, duration: 0.35 })]
    const out = quantizeNotes(notes, 0.5)
    expect(out.map((n) => n.start)).toEqual([0.5, 1])
    // durations are untouched unless asked
    expect(out[1].duration).toBe(0.35)
  })

  it('quantizes ends too, keeping a minimum length', () => {
    const out = quantizeNotes([note({ start: 0.53, duration: 0.6 })], 0.5, { ends: true })
    expect(out[0].start).toBe(0.5)
    expect(out[0].duration).toBe(0.5)
    const tiny = quantizeNotes([note({ start: 0.51, duration: 0.02 })], 0.5, { ends: true, minLength: 0.1 })
    expect(tiny[0].duration).toBeCloseTo(0.1)
  })

  it('selects only the notes a window would sound', () => {
    const notes = [note({ start: 0 }), note({ id: 'n2', start: 1 }), note({ id: 'n3', start: 2.9, duration: 0.4 })]
    expect(notesInWindow(notes, 0.5, 2).map((n) => n.id)).toEqual(['n2'])
    // a note that starts before the window but still rings inside it
    expect(notesInWindow([note({ start: 1.9, duration: 0.5 })], 2, 3)).toHaveLength(1)
  })

  it('moves a note without letting it go negative or off the keyboard', () => {
    const moved = moveNote(note(), { start: -1, pitch: 500 })
    expect(moved.start).toBe(0)
    expect(moved.pitch).toBe(108)
    expect(moveNote(note(), { duration: 0 }).duration).toBe(0.02)
  })
})

describe('CC lanes', () => {
  it('interpolates a controller between points and holds at the ends', () => {
    const cc7 = lane(7, [[1, 0], [3, 127]])
    expect(ccValueAt(cc7, 0)).toBe(0)
    expect(ccValueAt(cc7, 1)).toBe(0)
    expect(ccValueAt(cc7, 2)).toBeCloseTo(63.5, 6)
    expect(ccValueAt(cc7, 3)).toBe(127)
    expect(ccValueAt(cc7, 9)).toBe(127)
  })

  it('multiplies CC7 and CC11 into the note gain', () => {
    const cc = [lane(7, [[0, 127]]), lane(11, [[0, 64]])]
    expect(ccGainAt(cc, 0)).toBeCloseTo(64 / 127, 6)
    expect(ccGainAt([], 0)).toBe(1)
    expect(ccGainAt([lane(1, [[0, 0]])], 0)).toBe(1) // mod wheel does not change level
  })

  it('converts a controller ramp inside a note into context-time gain points', () => {
    const cc = [lane(7, [[0, 127], [2, 0]])]
    const curve = ccGainCurve({
      cc,
      clipStart: 10,
      noteRelStart: 0,
      noteDuration: 2,
      timelineFrom: 10,
      ctxAt: 5,
    })
    expect(curve[0]).toEqual({ time: 5, value: 1 })
    expect(curve[curve.length - 1]).toEqual({ time: 7, value: 0 })
    expect(curve.every((p, i) => i === 0 || p.time >= curve[i - 1].time)).toBe(true)
  })

  it('holds the first value when the note starts mid-ramp', () => {
    const cc = [lane(7, [[0, 127], [4, 0]])]
    const curve = ccGainCurve({
      cc,
      clipStart: 0,
      noteRelStart: 2,
      noteDuration: 1,
      timelineFrom: 2,
      ctxAt: 0,
    })
    expect(curve[0].time).toBe(0)
    expect(curve[0].value).toBeCloseTo(0.5, 1)
  })

  it('opens the filter with CC1 and leaves it alone otherwise', () => {
    expect(ccCutoff(undefined, 5000, 0)).toBe(5000)
    expect(ccCutoff([lane(1, [[0, 127]])], 5000, 0)).toBeCloseTo(5000, 6)
    expect(ccCutoff([lane(1, [[0, 0]])], 5000, 0)).toBeCloseTo(1750, 6)
  })
})
