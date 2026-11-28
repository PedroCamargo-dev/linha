import type { Instrument } from '../types'
import { midiToFreq } from './midi'

export type NoteNodes = {
  osc: OscillatorNode
  gain: GainNode
  filter: BiquadFilterNode
}

/**
 * One note of the built-in synth: oscillator -> low-pass -> attack/release
 * envelope -> destination. Shared by the live engine and the offline renderer,
 * so a bounce is the same instrument you monitored.
 */
export function scheduleNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  inst: Instrument,
  pitch: number,
  at: number,
  dur: number,
  velocity: number,
  opts: {
    gainCurve?: Array<{ time: number; value: number }>
    cutoff?: number
    /** input index on `dest`, for a ChannelMerger used by multichannel tracks */
    destInput?: number
  } = {},
): NoteNodes {
  const osc = ctx.createOscillator()
  osc.type = inst.wave
  osc.frequency.value = midiToFreq(pitch)

  const gain = ctx.createGain()
  const peak = Math.max(0.0001, inst.gain * Math.max(0.05, Math.min(1, velocity)))
  const attack = Math.min(inst.attack, dur / 3)
  const release = Math.min(inst.release, dur / 3)
  const curve = opts.gainCurve ?? []

  // value of the controller curve at a context time, held at the ends
  const valueAt = (t: number): number => {
    if (!curve.length) return 1
    if (t <= curve[0].time) return curve[0].value
    for (let i = 1; i < curve.length; i++) {
      const b = curve[i]
      if (t <= b.time) {
        const a = curve[i - 1]
        const span = b.time - a.time
        if (span <= 0) return b.value
        return a.value + ((b.value - a.value) * (t - a.time)) / span
      }
    }
    return curve[curve.length - 1].value
  }
  const level = (t: number) => peak * Math.max(0, valueAt(t))

  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(level(at + attack), at + attack)
  // controller changes inside the note become ramps on the envelope
  for (const p of curve) {
    if (p.time > at + attack && p.time < at + dur - release) {
      gain.gain.linearRampToValueAtTime(peak * Math.max(0, p.value), p.time)
    }
  }
  const sustainEnd = Math.max(at + attack, at + dur - release)
  gain.gain.linearRampToValueAtTime(level(sustainEnd), sustainEnd)
  gain.gain.linearRampToValueAtTime(0, at + dur)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = opts.cutoff ?? inst.cutoff

  osc.connect(filter)
  filter.connect(gain)
  gain.connect(dest, 0, Math.max(0, Math.round(opts.destInput ?? 0)))
  osc.start(at)
  osc.stop(at + dur + 0.02)
  return { osc, gain, filter }
}
