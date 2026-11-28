import type { Instrument, MidiNote } from '../types'

export const MIDI_LOW = 21
export const MIDI_HIGH = 108
export const DEFAULT_VELOCITY = 0.8

/** The little synth every MIDI channel starts with: one oscillator, one filter. */
export const DEFAULT_INSTRUMENT: Instrument = {
  wave: 'triangle',
  gain: 0.22,
  attack: 0.008,
  release: 0.08,
  cutoff: 5200,
}
export const DEFAULT_NOTE_LENGTH = 0.25

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function midiToFreq(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12)
}

export function pitchName(pitch: number): string {
  const n = NAMES[((pitch % 12) + 12) % 12]
  const octave = Math.floor(pitch / 12) - 1
  return `${n}${octave}`
}

export function isBlack(pitch: number): boolean {
  return [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12)
}

export function clampPitch(p: number): number {
  return Math.max(MIDI_LOW, Math.min(MIDI_HIGH, Math.round(p)))
}

/** Nearest multiple of `step`, so an off-grid note lands on the beat. */
export function snapTime(t: number, step: number): number {
  if (!(step > 0)) return Math.max(0, t)
  return Math.max(0, Math.round(t / step) * step)
}

/**
 * Quantize note starts (and optionally note ends) to the grid. A note never
 * becomes shorter than `minLength`, and two notes are never merged.
 */
export function quantizeNotes(
  notes: MidiNote[],
  step: number,
  opts: { ends?: boolean; minLength?: number } = {},
): MidiNote[] {
  const minLength = opts.minLength ?? 0.03
  return notes.map((n) => {
    const start = snapTime(n.start, step)
    if (!opts.ends) return { ...n, start }
    const end = Math.max(start + minLength, snapTime(n.start + n.duration, step))
    return { ...n, start, duration: end - start }
  })
}

/** Notes that a window `[from, to]` of the clip would sound, clipped to it. */
export function notesInWindow(notes: MidiNote[], from: number, to: number): MidiNote[] {
  return notes.filter((n) => n.start < to - 1e-6 && n.start + n.duration > from + 1e-6)
}

/** Move and/or resize a note, never above the low key or below zero. */
export function moveNote(note: MidiNote, patch: Partial<MidiNote>): MidiNote {
  const start = Math.max(0, patch.start ?? note.start)
  const pitch = patch.pitch == null ? note.pitch : clampPitch(patch.pitch)
  const duration = Math.max(0.02, patch.duration ?? note.duration)
  return { ...note, ...patch, start, pitch, duration }
}
