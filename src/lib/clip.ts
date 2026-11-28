import type { Clip } from '../types'
import { fadeGainAt, fadeLengths } from './fade'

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
  /** input index on `dest`, for a ChannelMerger used by multichannel tracks */
  destInput?: number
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
  const destInput = Math.max(0, Math.round(args.destInput ?? 0))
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
  // shift the envelope when the graph starts late (t0 > when)
  const late = t0 - when
  const posStart = audibleFrom - clip.start + late
  const posEnd = audibleTo - clip.start
  const { fadeIn, fadeOut } = fadeLengths(clip, slice)
  const outBegin = clip.duration - fadeOut

  fade.gain.setValueAtTime(fadeGainAt(clip, posStart, slice), t0)
  if (fadeIn > 0 && posStart < fadeIn) {
    fade.gain.linearRampToValueAtTime(1, t0 + (fadeIn - posStart))
  }
  if (fadeOut > 0 && posEnd > outBegin) {
    if (posStart < outBegin) {
      fade.gain.setValueAtTime(1, t0 + (outBegin - posStart))
    }
    fade.gain.linearRampToValueAtTime(fadeGainAt(clip, posEnd, slice), t0 + (posEnd - posStart))
  } else if (fadeOut > 0) {
    fade.gain.setValueAtTime(1, t0 + (posEnd - posStart))
  }
  src.connect(fade)
  fade.connect(dest, 0, destInput)
  src.start(t0, offset, duration)
  return src
}
