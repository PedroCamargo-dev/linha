import type { Clip } from '../types'
import { XFADE } from './takes'

export type ClipWindow = { from: number; to: number; compStart: boolean; compEnd: boolean }

/**
 * Play a window of an audio clip on a graph. A 4 ms fade at each end keeps cuts
 * and trims click-free; at a comp seam the fade opens up to `XFADE`, which turns
 * the join into a crossfade with the neighbouring take.
 *
 * Shared by the live engine and the offline renderer so a bounce matches the
 * transport.
 */
export function scheduleAudioClip(args: {
  ctx: BaseAudioContext
  dest: AudioNode
  buffer: AudioBuffer
  clip: Clip
  slice?: ClipWindow
  /** timeline position the graph starts at */
  fromPos: number
  /** context time that corresponds to `fromPos` */
  atTime: number
  /** timeline position where playback stops */
  end: number
  now?: number
}): AudioBufferSourceNode | null {
  const { ctx, dest, buffer, clip, slice, fromPos, atTime, end } = args
  const now = args.now ?? ctx.currentTime
  const clipStart = slice ? slice.from : clip.start
  const clipEnd = slice ? slice.to : clip.start + clip.duration
  if (clipEnd <= fromPos || clipStart >= end) return null

  const audibleFrom = Math.max(clipStart, fromPos)
  const audibleTo = Math.min(clipEnd, end)
  const when = atTime + (audibleFrom - fromPos)
  if (when < now - 0.02) return null
  const offset = clip.offset + (audibleFrom - clip.start)
  const duration = audibleTo - audibleFrom
  if (duration <= 0) return null

  const src = ctx.createBufferSource()
  src.buffer = buffer
  const fade = ctx.createGain()
  const t0 = Math.max(when, now)
  const inLen = Math.min(slice?.compStart ? XFADE : 0.004, duration / 2)
  const outLen = Math.min(slice?.compEnd ? XFADE : 0.004, duration / 2)
  fade.gain.setValueAtTime(0, t0)
  fade.gain.linearRampToValueAtTime(1, t0 + inLen)
  fade.gain.setValueAtTime(1, Math.max(t0 + inLen, t0 + duration - outLen))
  fade.gain.linearRampToValueAtTime(0, t0 + duration)
  src.connect(fade)
  fade.connect(dest)
  src.start(t0, offset, duration)
  return src
}
