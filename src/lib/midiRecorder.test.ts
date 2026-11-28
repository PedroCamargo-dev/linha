import { describe, expect, it } from 'vitest'
import { MidiRecorder } from './midiRecorder'

describe('MIDI recorder', () => {
  it('pairs note-on and note-off into a note', () => {
    const r = new MidiRecorder()
    r.noteOn(60, 0.8, 1.0)
    r.noteOff(60, 1.5)
    expect(r.finish(2)).toEqual([{ pitch: 60, velocity: 0.8, start: 1.0, duration: 0.5 }])
  })

  it('closes a held note when recording stops', () => {
    const r = new MidiRecorder()
    r.noteOn(64, 0.5, 0.25)
    expect(r.active).toBe(1)
    const notes = r.finish(1.25)
    expect(notes).toHaveLength(1)
    expect(notes[0].duration).toBeCloseTo(1, 6)
  })

  it('re-triggers the same pitch instead of overwriting it', () => {
    const r = new MidiRecorder()
    r.noteOn(60, 0.6, 0)
    r.noteOn(60, 0.9, 0.4)
    r.noteOff(60, 1)
    const notes = r.finish(1)
    expect(notes).toHaveLength(2)
    expect(notes[0]).toMatchObject({ start: 0, velocity: 0.6 })
    expect(notes[0].duration).toBeCloseTo(0.4, 6)
    expect(notes[1].start).toBeCloseTo(0.4, 6)
  })

  it('ignores a note-off without a matching note-on', () => {
    const r = new MidiRecorder()
    r.noteOff(72, 3)
    expect(r.finish(4)).toEqual([])
  })

  it('treats note-on with velocity 0 as a note-off', () => {
    const r = new MidiRecorder()
    r.noteOn(60, 0.7, 0)
    r.noteOn(60, 0, 0.5)
    const notes = r.finish(1)
    expect(notes).toHaveLength(1)
    expect(notes[0].duration).toBeCloseTo(0.5, 6)
  })

  it('never returns a note shorter than the minimum', () => {
    const r = new MidiRecorder(0.02)
    r.noteOn(60, 0.7, 1)
    r.noteOff(60, 1.0001)
    expect(r.finish(2)[0].duration).toBe(0.02)
  })

  it('keeps several pitches open at once and sorts the take', () => {
    const r = new MidiRecorder()
    r.noteOn(67, 0.8, 1.5)
    r.noteOn(60, 0.8, 0.5)
    r.noteOff(60, 1.0)
    r.noteOff(67, 2.0)
    const notes = r.finish(2.5)
    expect(notes.map((n) => n.start)).toEqual([0.5, 1.5])
    expect(notes.map((n) => n.pitch)).toEqual([60, 67])
  })

  it('clamps velocity into the playable range', () => {
    const r = new MidiRecorder()
    r.noteOn(60, 2, 0)
    r.noteOn(61, 0.001, 0)
    const notes = r.finish(1)
    expect(notes.find((n) => n.pitch === 60)!.velocity).toBe(1)
    expect(notes.find((n) => n.pitch === 61)!.velocity).toBe(0.05)
  })
})
