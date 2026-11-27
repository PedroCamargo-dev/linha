import type { Clip, Project, Track } from '../types'

export const TRACK_COLORS = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6']
export const TRACK_HEX = ['#dd6f55', '#d9b44a', '#7fa06a', '#6f96b5', '#b48fb0', '#c9c0a4']

export function trackColor(index: number): string {
  return `var(${TRACK_COLORS[index % TRACK_COLORS.length]})`
}

export function trackHex(index: number): string {
  return TRACK_HEX[index % TRACK_HEX.length]
}

const STEM_SLOT: Record<string, number> = {
  vocals: 0,
  voz: 0,
  drums: 1,
  bateria: 1,
  bass: 2,
  baixo: 2,
  other: 3,
  outros: 3,
  piano: 4,
  guitar: 5,
  guitarra: 5,
}

export function slotForStem(name: string): number {
  return STEM_SLOT[name.toLowerCase()] ?? 4
}

let n = 0
export function uid(prefix: string): string {
  n += 1
  return `${prefix}-${Date.now().toString(36)}-${n}`
}

export function emptyProject(): Project {
  return {
    name: 'Sessão sem nome',
    bpm: 128,
    beatsPerBar: 4,
    tracks: [],
    loop: { enabled: false, start: 0, end: 8 },
    duration: 0,
  }
}

export function newTrack(opts: {
  name: string
  color: number
  kind: 'stem' | 'instrument'
  source: string
}): Track {
  return {
    id: uid('trk'),
    name: opts.name,
    color: opts.color,
    volume: 0.85,
    pan: 0,
    mute: false,
    solo: false,
    armed: false,
    kind: opts.kind,
    source: opts.source,
    clips: [],
  }
}

export function newClip(bufferId: string, name: string, start: number, duration: number, take: number): Clip {
  return {
    id: uid('clip'),
    bufferId,
    name,
    start,
    offset: 0,
    duration,
    take,
  }
}

export function projectDuration(tracks: Track[]): number {
  let max = 0
  for (const t of tracks) {
    for (const c of t.clips) max = Math.max(max, c.start + c.duration)
  }
  return max
}

export function findClip(tracks: Track[], clipId: string): { track: Track; clip: Clip } | null {
  for (const track of tracks) {
    const clip = track.clips.find((c) => c.id === clipId)
    if (clip) return { track, clip }
  }
  return null
}

export const PRESET_NAMES = ['Instrumento', 'Guitarra', 'Voz', 'Teclado', 'Baixo', 'Percussão']
