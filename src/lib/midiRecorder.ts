export type CapturedNote = {
  pitch: number
  /** 0..1 */
  velocity: number
  /** timeline seconds */
  start: number
  duration: number
}

type OpenNote = { start: number; velocity: number }

/**
 * Pairs note-on and note-off from a MIDI input into notes with timeline
 * positions. Kept free of Web MIDI so the timing rules can be tested: a note
 * that never gets a note-off is closed when recording stops, and a repeated
 * note-on re-triggers instead of overwriting the first one.
 */
export class MidiRecorder {
  private open = new Map<number, OpenNote>()
  private done: CapturedNote[] = []
  private minLength: number

  constructor(minLength = 0.02) {
    this.minLength = minLength
  }

  get active(): number {
    return this.open.size
  }

  noteOn(pitch: number, velocity: number, at: number) {
    if (velocity <= 0) {
      this.noteOff(pitch, at)
      return
    }
    const existing = this.open.get(pitch)
    if (existing) {
      this.done.push({
        pitch,
        velocity: existing.velocity,
        start: existing.start,
        duration: Math.max(this.minLength, at - existing.start),
      })
    }
    this.open.set(pitch, { start: at, velocity: Math.max(0.05, Math.min(1, velocity)) })
  }

  noteOff(pitch: number, at: number) {
    const note = this.open.get(pitch)
    if (!note) return
    this.open.delete(pitch)
    this.done.push({
      pitch,
      velocity: note.velocity,
      start: note.start,
      duration: Math.max(this.minLength, at - note.start),
    })
  }

  /** Close whatever is still held and hand back the take, in time order. */
  finish(at: number): CapturedNote[] {
    for (const pitch of [...this.open.keys()]) this.noteOff(pitch, at)
    return [...this.done].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  }
}
