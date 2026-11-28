import type { Clip, Track } from '../types'

/** overlap between two takes at a comp join */
export const XFADE = 0.010

export type Slice = {
  clip: Clip
  /** window of the clip that is heard, already bled into the neighbours */
  from: number
  to: number
  /** the seam starts/ends here, so the audio needs a crossfade, not a cut */
  compStart: boolean
  compEnd: boolean
}

const overlaps = (a: Clip, b: Clip) =>
  a.start < b.start + b.duration - 1e-6 && b.start < a.start + a.duration - 1e-6

/**
 * Which take is heard where. Two clips overlap as takes of the same passage
 * only when they share the span: the highest take wins, the others are muted
 * and become alternatives for comping. Clips that do not overlap (a MIDI part
 * next to an audio take) all play, and a comp region overrides both.
 *
 * Shared by the live engine and the offline renderer, so a bounce sounds like
 * what you heard.
 */
export function slicesFor(track: Track, xfade = XFADE): Slice[] {
  const out: Slice[] = []
  if (!track.clips.length) return out

  const regions = [...(track.comp ?? [])].sort((a, b) => a.from - b.from)

  /** A higher take covers this instant of the passage, so the take is muted here. */
  const shadowedAt = (clip: Clip, t: number): boolean =>
    track.clips.some(
      (o) =>
        o.id !== clip.id &&
        o.take > clip.take &&
        overlaps(o, clip) &&
        t >= o.start - 1e-9 &&
        t < o.start + o.duration - 1e-9,
    )

  /** A comp region forces one clip; everywhere else the takes rule applies. */
  const regionOwnerAt = (t: number): string | null => {
    const r = regions.find((r) => t >= r.from && t < r.to)
    return r ? r.clipId : null
  }

  for (const clip of track.clips) {
    const clipStart = clip.start
    const clipEnd = clip.start + clip.duration
    const cuts = new Set<number>([clipStart, clipEnd])
    for (const r of regions) {
      for (const t of [r.from, r.to]) if (t > clipStart && t < clipEnd) cuts.add(t)
    }
    // a higher take that only covers part of this clip splits it there
    for (const o of track.clips) {
      if (o.id === clip.id || o.take <= clip.take || !overlaps(o, clip)) continue
      for (const t of [o.start, o.start + o.duration]) {
        if (t > clipStart + 1e-9 && t < clipEnd - 1e-9) cuts.add(t)
      }
    }
    const sorted = [...cuts].sort((a, b) => a - b)
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i]
      const b = sorted[i + 1]
      const mid = (a + b) / 2
      const owner = regionOwnerAt(mid)
      if (owner ? owner !== clip.id : shadowedAt(clip, mid)) continue
      const startsAtClip = a <= clipStart + 1e-6
      const endsAtClip = b >= clipEnd - 1e-6
      out.push({
        clip,
        from: startsAtClip ? a : a - xfade,
        to: endsAtClip ? b : b + xfade,
        compStart: !startsAtClip,
        compEnd: !endsAtClip,
      })
    }
  }
  return out
}
