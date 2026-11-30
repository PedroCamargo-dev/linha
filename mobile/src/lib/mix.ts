// Regra de ganho do mix compartilhada entre UI e exportação.
// O gesto do usuário (volume, mute, solo) vira um ganho efetivo por stem; o
// pan é aplicado depois pelo `StereoPannerNode` no playback e pela lei
// equivalente no `MixRenderer` nativo.

import type { Stem } from './stems'

/** Estado de um stem no mixer, como a UI mantém. */
export interface StemState {
  stem: Stem
  /** Volume do fader, 0..1. */
  volume: number
  mute: boolean
  solo: boolean
  /** Pan, -1..1. */
  pan: number
}

/** Ganho e pan resolvidos de um stem para o render/playback. */
export interface StemMix {
  gain: number
  pan: number
}

/**
 * Ganho efetivo do playback: mute zera; com qualquer solo ativo, só os stems
 * soloed soam; caso contrário vale o volume do fader.
 */
export function effectiveGain(
  state: { volume: number; mute: boolean; solo: boolean },
  anySolo: boolean,
): number {
  if (state.mute) return 0
  if (anySolo && !state.solo) return 0
  return state.volume
}

/**
 * Resolve o mix inteiro: aplica [effectiveGain] a cada stem (o solo de
 * qualquer um silencia os demais) e repassa o pan sem alteração.
 */
export function resolveMix(states: StemState[]): Record<Stem, StemMix> {
  const anySolo = states.some((state) => state.solo)
  const mix = {} as Record<Stem, StemMix>
  for (const state of states) {
    mix[state.stem] = { gain: effectiveGain(state, anySolo), pan: state.pan }
  }
  return mix
}
