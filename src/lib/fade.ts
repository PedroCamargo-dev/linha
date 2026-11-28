import type { Clip } from '../types'
import { XFADE } from './takes'

/** default de-click at a cut, and the longer seam used by comping */
export const DECLICK = 0.004

export type FadeWindow = { compStart: boolean; compEnd: boolean }

/**
 * Fade lengths for a clip, in seconds. An explicit value on the clip wins;
 * otherwise a plain cut gets a 4 ms de-click and a comp seam gets `XFADE`.
 */
export function fadeLengths(clip: Clip, slice?: FadeWindow): { fadeIn: number; fadeOut: number } {
  const half = Math.max(0, clip.duration / 2)
  const inLen = clip.fadeIn ?? (slice?.compStart ? XFADE : DECLICK)
  const outLen = clip.fadeOut ?? (slice?.compEnd ? XFADE : DECLICK)
  return {
    fadeIn: Math.max(0, Math.min(half, inLen)),
    fadeOut: Math.max(0, Math.min(half, outLen)),
  }
}

/**
 * Gain of the clip at `pos` seconds into its own material (0..clip.duration),
 * with linear fade in and out. This is the envelope the audio graph follows.
 */
export function fadeGainAt(clip: Clip, pos: number, slice?: FadeWindow): number {
  const { fadeIn, fadeOut } = fadeLengths(clip, slice)
  let gain = 1
  if (fadeIn > 0 && pos < fadeIn) gain = Math.max(0, pos / fadeIn)
  if (fadeOut > 0) {
    const outBegin = clip.duration - fadeOut
    if (pos > outBegin) gain = Math.min(gain, Math.max(0, (clip.duration - pos) / fadeOut))
  }
  return Math.max(0, Math.min(1, gain))
}
