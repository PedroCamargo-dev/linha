import type { Clip, Project, Track } from '../types'

export const TRACK_COLORS = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6']
export const TRACK_HEX = [
  '#dd6f55', // clay — vocal
  '#d9b44a', // ochre — drums
  '#7fa06a', // moss — bass
  '#6f96b5', // slate — other / instrumental
  '#b48fb0', // mauve — piano
  '#c9c0a4', // bone — guitar
  '#74a3a0', // teal — back-vocal
  '#b8745a', // copper — kick
  '#8f9a5f', // olive — snare
  '#6e7f9e', // steel — toms
  '#c08a7a', // rose — hi-hat
  '#7d9c8a', // sage — ride
  '#9a8fb5', // lavender — crash
]

export function trackColor(index: number): string {
  return `var(${TRACK_COLORS[index % TRACK_COLORS.length]})`
}

export function trackHex(index: number): string {
  return TRACK_HEX[index % TRACK_HEX.length]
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
    groups: [],
    markers: [],
    tempoMap: [],
    loop: { enabled: false, start: 0, end: 8 },
    punch: { enabled: false, in: 0, out: 4 },
    duration: 0,
  }
}

export function newTrack(opts: {
  name: string
  color: number
  kind: 'stem' | 'instrument'
  source: string
  sourcePath?: string
  inputId?: string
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
    sourcePath: opts.sourcePath,
    inputId: opts.inputId,
    sends: [],
    stem: opts.name,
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
