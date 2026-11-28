import type { CCLane, Instrument, MidiNote } from '../types'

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

/** Raw value (0..127) of a controller lane at clip-relative time `t`. */
export function ccValueAt(lane: CCLane, t: number): number {
  if (!lane.points.length) return 0
  const pts = [...lane.points].sort((a, b) => a.time - b.time)
  if (t <= pts[0].time) return pts[0].value
  const last = pts[pts.length - 1]
  if (t >= last.time) return last.value
  for (let i = 1; i < pts.length; i++) {
    const b = pts[i]
    if (t <= b.time) {
      const a = pts[i - 1]
      const span = b.time - a.time
      if (span <= 0) return b.value
      return a.value + ((b.value - a.value) * (t - a.time)) / span
    }
  }
  return last.value
}

/** What CC7 (volume) and CC11 (expression) do to the gain at clip time `t`. */
export function ccGainAt(cc: CCLane[] | undefined, t: number): number {
  if (!cc?.length) return 1
  let gain = 1
  for (const lane of cc) {
    if (lane.controller !== 7 && lane.controller !== 11) continue
    if (!lane.points.length) continue
    gain *= Math.max(0, Math.min(127, ccValueAt(lane, t))) / 127
  }
  return gain
}

/** CC1 opens the filter, the way a mod wheel brightens a synth. */
export function ccCutoff(cc: CCLane[] | undefined, base: number, t: number): number {
  const lane = cc?.find((l) => l.controller === 1)
  if (!lane?.points.length) return base
  const v = Math.max(0, Math.min(127, ccValueAt(lane, t))) / 127
  return base * (0.35 + 0.65 * v)
}

export type GainPoint = { time: number; value: number }

/**
 * Gain multiplier curve for one note, in context time. The points are the CC
 * changes that happen inside the note, so a ramp inside a sustained note is
 * heard as a swell, not just at the next note.
 */
export function ccGainCurve(args: {
  cc?: CCLane[]
  clipStart: number
  noteRelStart: number
  noteDuration: number
  /** timeline position the graph starts at */
  timelineFrom: number
  /** context time of `timelineFrom` */
  ctxAt: number
}): GainPoint[] {
  const { cc, clipStart, noteRelStart, noteDuration, timelineFrom, ctxAt } = args
  const lanes = (cc ?? []).filter((l) => (l.controller === 7 || l.controller === 11) && l.points.length)
  if (!lanes.length) return []
  const t0 = clipStart + noteRelStart
  const t1 = t0 + noteDuration
  const from = Math.max(t0, timelineFrom)
  if (t1 <= from) return []
  const times = new Set<number>([from, t1])
  for (const lane of lanes) {
    for (const p of lane.points) {
      const abs = clipStart + p.time
      if (abs > from && abs < t1) times.add(abs)
    }
  }
  return [...times]
    .sort((a, b) => a - b)
    .map((t) => ({ time: ctxAt + (t - timelineFrom), value: ccGainAt(lanes, t - clipStart) }))
}

/** Move and/or resize a note, never above the low key or below zero. */
export function moveNote(note: MidiNote, patch: Partial<MidiNote>): MidiNote {
  const start = Math.max(0, patch.start ?? note.start)
  const pitch = patch.pitch == null ? note.pitch : clampPitch(patch.pitch)
  const duration = Math.max(0.02, patch.duration ?? note.duration)
  return { ...note, ...patch, start, pitch, duration }
}
