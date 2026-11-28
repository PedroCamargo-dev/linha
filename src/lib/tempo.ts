import type { TempoPoint } from '../types'

/** anything that can answer "what tempo is here": a project or the engine state */
export type TempoSource = { bpm: number; beatsPerBar: number; tempoMap?: TempoPoint[] }

export type TempoSegment = {
  /** where this tempo starts */
  from: number
  /** where the next one starts, or Infinity */
  to: number
  bpm: number
  beatsPerBar: number
  /** id of the marker that opened the segment, null for the session tempo */
  pointId: string | null
}

/**
 * A tempo marker starts a new bar, the way a conductor would. That keeps the
 * grid trivial to reason about and is what most people expect from a tempo
 * point dropped on a bar line.
 */
export function tempoSegments(project: TempoSource): TempoSegment[] {
  const points = [...(project.tempoMap ?? [])]
    .filter((p) => p.bpm > 0)
    .sort((a, b) => a.time - b.time)

  const segments: TempoSegment[] = []
  let cursor = 0
  let bpm = project.bpm
  let beatsPerBar = project.beatsPerBar
  let pointId: string | null = null

  for (const p of points) {
    if (p.time > cursor) {
      segments.push({ from: cursor, to: p.time, bpm, beatsPerBar, pointId })
      cursor = p.time
    }
    bpm = p.bpm
    beatsPerBar = p.beatsPerBar
    pointId = p.id
    // two markers on the same instant: the later one wins
    if (segments.length && segments[segments.length - 1].from === p.time && segments[segments.length - 1].pointId === p.id) {
      segments[segments.length - 1] = { from: p.time, to: Infinity, bpm, beatsPerBar, pointId: p.id }
    }
  }
  segments.push({ from: cursor, to: Infinity, bpm, beatsPerBar, pointId })
  return segments
}

/**
 * The marker that governs `t` — the one a BPM edit should rewrite. Null means
 * the session tempo is in force there (no marker yet, or before the first one).
 */
export function tempoPointAt(project: TempoSource, t: number): TempoPoint | null {
  const points = [...(project.tempoMap ?? [])].filter((p) => p.bpm > 0).sort((a, b) => a.time - b.time)
  let found: TempoPoint | null = null
  for (const p of points) {
    if (p.time <= t + 1e-9) found = p
    else break
  }
  return found
}

export function segmentAt(segments: TempoSegment[], t: number): TempoSegment {
  let found = segments[0]
  for (const s of segments) {
    if (s.from <= t + 1e-9) found = s
    else break
  }
  return found
}

export function bpmAt(project: TempoSource, t: number): number {
  return segmentAt(tempoSegments(project), t).bpm
}

export function beatAt(project: TempoSource, t: number): number {
  return 60 / bpmAt(project, t)
}

export type BeatTick = { time: number; bar: boolean; barIndex: number }

/**
 * Beat and bar positions from `from` until `until`, honouring every tempo
 * change. Each segment restarts its bar count, so the grid never drifts.
 */
export function beatTicks(project: TempoSource, from: number, until: number): BeatTick[] {
  const segments = tempoSegments(project)
  const out: BeatTick[] = []
  let barIndex = 0

  for (const s of segments) {
    if (s.from >= until) break
    const end = Math.min(s.to, until)
    if (end <= from) {
      const beatLen = 60 / s.bpm
      const beatsInSeg = Math.max(1, Math.round((end - s.from) / beatLen))
      barIndex += Math.ceil(beatsInSeg / s.beatsPerBar)
      continue
    }
    const beatLen = 60 / s.bpm
    const startBeat = Math.max(0, Math.floor((from - s.from) / beatLen - 1e-9))
    const lastBeat = Math.floor((end - s.from) / beatLen - 1e-9)
    for (let b = startBeat; b <= lastBeat; b++) {
      const time = s.from + b * beatLen
      if (time < from - 1e-9) continue
      if (time > until + 1e-9) break
      const inBar = b % s.beatsPerBar
      out.push({
        time,
        bar: inBar === 0,
        barIndex: barIndex + Math.floor(b / s.beatsPerBar),
      })
    }
    const beatsInSeg = Math.max(1, Math.round((end - s.from) / beatLen))
    barIndex += Math.ceil(beatsInSeg / s.beatsPerBar)
  }
  return out
}

export const DEFAULT_TEMPO: Omit<TempoPoint, 'id'> = { time: 0, bpm: 120, beatsPerBar: 4 }

export function snapStepAt(src: TempoSource, t: number, mode: 'off' | 'beat' | 'bar'): number {
  if (mode === 'off') return 0
  const seg = segmentAt(tempoSegments(src), t)
  const beat = 60 / seg.bpm
  return mode === 'bar' ? beat * seg.beatsPerBar : beat
}

/**
 * Musical position, honouring the tempo map: each marker starts a new bar, so
 * the counter never drifts from the grid the user sees.
 */
export function barsBeatsAt(src: TempoSource, t: number): string {
  const segments = tempoSegments(src)
  let bars = 1
  for (const s of segments) {
    const beatLen = 60 / s.bpm
    if (s.to !== Infinity && t >= s.to) {
      const beats = Math.round((s.to - s.from) / beatLen)
      bars += Math.ceil(beats / s.beatsPerBar)
      continue
    }
    const into = Math.max(0, (t - s.from) / beatLen)
    const bar = bars + Math.floor(into / s.beatsPerBar)
    const beat = Math.floor(into % s.beatsPerBar) + 1
    const tick = Math.floor((into % 1) * 4) + 1
    return `${bar}.${beat}.${tick}`
  }
  return '1.1.1'
}
