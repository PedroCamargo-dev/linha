/**
 * A clip's `offset` and `duration` live in the processed (stretched) buffer, so
 * changing the stretch has to map them through the base buffer. Keeping this
 * arithmetic in one function is what stops repeated stretches from drifting.
 */
export function relengthClip(
  clip: { offset: number; duration: number; stretch?: number },
  nextStretch: number,
): { offset: number; duration: number } {
  const current = clip.stretch ?? 1
  const baseOffset = clip.offset / current
  const baseDuration = clip.duration / current
  return {
    offset: Math.round(baseOffset * nextStretch * 1e6) / 1e6,
    duration: Math.round(baseDuration * nextStretch * 1e6) / 1e6,
  }
}

/** Clamp helpers shared by the UI and the backend limits. */
export const PITCH_LIMIT = 24
export const STRETCH_MIN = 0.25
export const STRETCH_MAX = 4

export function clampPitch(semitones: number): number {
  return Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, Math.round(semitones)))
}

export function clampStretch(factor: number): number {
  return Math.max(STRETCH_MIN, Math.min(STRETCH_MAX, factor))
}
