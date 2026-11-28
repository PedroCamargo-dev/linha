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
): NoteNodes {
  const osc = ctx.createOscillator()
  osc.type = inst.wave
  osc.frequency.value = midiToFreq(pitch)

  const gain = ctx.createGain()
  const peak = Math.max(0.0001, inst.gain * Math.max(0.05, Math.min(1, velocity)))
  const attack = Math.min(inst.attack, dur / 3)
  const release = Math.min(inst.release, dur / 3)
  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(peak, at + attack)
  gain.gain.setValueAtTime(peak, Math.max(at + attack, at + dur - release))
  gain.gain.linearRampToValueAtTime(0, at + dur)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = inst.cutoff

  osc.connect(filter)
  filter.connect(gain)
  gain.connect(dest)
  osc.start(at)
  osc.stop(at + dur + 0.02)
  return { osc, gain, filter }
}
