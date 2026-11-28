export type ExportContainer = 'wav' | 'flac' | 'mp3' | 'ogg'

export type StemName = 'vocals' | 'drums' | 'bass' | 'other'

export type CCController = 1 | 7 | 11

export type CCPoint = {
  id: string
  /** seconds from the clip start */
  time: number
  /** 0..127, the MIDI controller range */
  value: number
}

export type CCLane = {
  controller: CCController
  points: CCPoint[]
}

export type MidiNote = {
  id: string
  /** MIDI note number, 21 (A0) .. 108 (C8) */
  pitch: number
  /** seconds from the clip start */
  start: number
  duration: number
  /** 0..1 — 0.8 is the default, never silent */
  velocity: number
}

export type Instrument = {
  wave: 'sawtooth' | 'square' | 'triangle' | 'sine'
  /** linear output level of the oscillator */
  gain: number
  attack: number
  release: number
  /** low-pass cutoff in Hz, 18000 means effectively open */
  cutoff: number
}

export type Clip = {
  id: string
  /** 'audio' by default; a MIDI clip carries notes instead of a buffer */
  kind?: 'audio' | 'midi'
  /** notes, when kind is 'midi' (times are relative to the clip start) */
  notes?: MidiNote[]
  /** controller lanes: 1 mod wheel, 7 volume, 11 expression */
  cc?: CCLane[]
  bufferId: string
  name: string
  /** seconds on the timeline */
  start: number
  /** seconds into the buffer */
  offset: number
  /** seconds of the buffer used */
  duration: number
  take: number
  /** the untransformed buffer, so a speed change never compounds */
  baseBufferId?: string
  /** pitch shift in semitones, applied to the base buffer */
  pitch?: number
  /** duration factor (2 = twice as long), pitch preserved */
  stretch?: number
  /** fade in/out in seconds; absent means the 4 ms de-click (or 10 ms at a comp seam) */
  fadeIn?: number
  fadeOut?: number
  /** which channel of the track this clip feeds (0-based), for multichannel tracks */
  channel?: number
}

export type Group = {
  id: string
  name: string
  collapsed: boolean
  mute: boolean
  solo: boolean
}

export type TempoPoint = {
  id: string
  /** where this tempo starts, in seconds */
  time: number
  bpm: number
  beatsPerBar: number
}

export type Marker = {
  id: string
  time: number
  name: string
}

export type SnapMode = 'off' | 'beat' | 'bar'

export type Send = {
  id: string
  /** destination track id */
  to: string
  /** 0..1.5 linear */
  gain: number
  /** pre-fader taps before the volume/mute gain */
  preFader: boolean
  /** for a multichannel destination, which stereo pair receives the send */
  toPair?: number
}

export type AutomationPoint = {
  id: string
  /** seconds on the timeline */
  time: number
  /** 0..1.2 for volume, -1..1 for pan */
  value: number
  /** how to reach this point: ramp from the previous one, or jump */
  curve: 'linear' | 'hold'
}

export type Envelope = {
  param: 'volume' | 'pan'
  points: AutomationPoint[]
}

export type Compressor = {
  enabled: boolean
  /** detector source: another track's signal, or null to compress itself */
  from: string | null
  /** tap before the source fader (usual for ducking) */
  preFader: boolean
  /** detector gain, linear */
  detGain: number
  /** dBFS */
  threshold: number
  ratio: number
  /** seconds */
  attack: number
  release: number
  /** dB of makeup gain */
  makeup: number
}

export type CompRegion = {
  id: string
  /** timeline window where `clipId` is the audible take */
  from: number
  to: number
  clipId: string
}

export type Track = {
  id: string
  name: string
  /** one of the palette slots, 1..5 */
  color: number
  volume: number
  pan: number
  mute: boolean
  solo: boolean
  armed: boolean
  kind: 'stem' | 'instrument'
  source: string
  /** which group (folder) this channel belongs to */
  group?: string
  /** where this channel sends a copy of its signal */
  sends?: Send[]
  /** parameter envelopes; when present they drive the fader/pan during playback */
  automation?: Envelope[]
  /** comped ranges: which take plays where */
  comp?: CompRegion[]
  /** channel layout of this track: 1, 2, 4 or 6 */
  channels?: number
  /** one pan per stereo pair, front first */
  pans?: number[]
  /** the synth used to play this channel's MIDI clips */
  instrument?: Instrument
  /** insert compressor; with `from` set, its detector is a sidechain */
  compressor?: Compressor
  /** which audio input this channel records from (device id) */
  inputId?: string
  /** where the audio came from on disk, when it is still there (re-separation) */
  sourcePath?: string
  /** the stem name this channel came from, when it came from a model */
  stem?: string
  clips: Clip[]
}

export type Project = {
  name: string
  bpm: number
  beatsPerBar: number
  tracks: Track[]
  groups: Group[]
  markers: Marker[]
  tempoMap: TempoPoint[]
  loop: { enabled: boolean; start: number; end: number }
  /** explicit record window: playback starts here and the take is cut to it */
  punch: { enabled: boolean; in: number; out: number }
  duration: number
}

export type Transport = {
  playing: boolean
  recording: boolean
  position: number
}

export type SepStem = {
  stem: string
  name: string
  path: string
  data: Uint8Array
}

export type SepResult = { ok: true; cached: boolean; stems: SepStem[] } | { ok: false; error: string }

export type SepCheck = {
  demucs: { python: string; version: string; torch: string } | null
  audioSeparator: { python: string; version: string } | null
}

export type SessionPayload = {
  name: string
  bpm: number
  beatsPerBar: number
  loop: { enabled: boolean; start: number; end: number }
  punch: { enabled: boolean; in: number; out: number }
  groups: Group[]
  markers: Marker[]
  tempoMap: TempoPoint[]
  inputOffset: number
  speed?: number
  tracks: Array<Omit<Track, 'clips'> & { clips: Array<Omit<Clip, 'bufferId'> & { buffer: string }> }>
  audio: Array<{ key: string; bytes: Uint8Array }>
}

export type SessionFile = {
  path: string
  dir: string
  session: {
    schema: number
    name: string
    bpm: number
    beatsPerBar: number
    loop: { enabled: boolean; start: number; end: number }
    punch?: { enabled: boolean; in: number; out: number }
    groups?: Group[]
    markers?: Marker[]
    tempoMap?: TempoPoint[]
    inputOffset?: number
    tracks: Array<{
      id: string
      name: string
      color: number
      volume: number
      pan: number
      mute: boolean
      solo: boolean
      kind: 'stem' | 'instrument'
      source: string
      stem?: string
      group?: string
      inputId?: string
      sends?: Send[]
      instrument?: Instrument
      compressor?: Compressor
      channels?: number
      pans?: number[]
      clips: Array<{
        id: string
        name: string
        kind?: 'audio' | 'midi'
        notes?: MidiNote[]
        cc?: CCLane[]
        pitch?: number
        fadeIn?: number
        fadeOut?: number
        channel?: number
        stretch?: number
        start: number
        offset: number
        duration: number
        take: number
        file: string | null
      }>
    }>
  }
  files: Array<{ rel: string; path: string; data?: Uint8Array; missing?: boolean }>
}

export type NativeFile = {
  name: string
  path?: string
  size?: number
  data: Uint8Array
  error?: string
}

declare global {
  interface Window {
    linha?: {
      isDesktop: true
      openAudio: () => Promise<NativeFile[]>
      pathForFile: (file: File) => string | undefined
      readFile: (p: string) => Promise<NativeFile>
      appInfo: () => Promise<{ platform: string; version: string; electron: string; userData: string }>
      saveSession: (
        payload: SessionPayload,
        opts?: { path?: string },
      ) => Promise<{ path: string; files: number } | null>
      openSession: (opts?: { path?: string }) => Promise<SessionFile | null>
      settings: {
        load: () => Promise<{ keymap: Record<string, string>; theme: Record<string, string> }>
        reload: () => Promise<{ keymap: Record<string, string>; theme: Record<string, string> }>
        saveKeymap: (keymap: Record<string, string>, sessionPath?: string) => Promise<Record<string, string>>
        loadFor: (sessionPath?: string) => Promise<{
          keymap: Record<string, string>
          theme: Record<string, string>
          scope: 'global' | 'project'
          dir?: string
        }>
        saveFor: (
          sessionPath: string,
          payload: { keymap?: Record<string, string>; theme?: Record<string, string> },
        ) => Promise<{ ok: boolean; dir?: string; error?: string }>
        openFolder: () => Promise<string>
      }
      scripts: {
        list: () => Promise<string[]>
        read: (name: string) => Promise<string>
        openFolder: () => Promise<string>
        writeSample: () => Promise<{ created: boolean }>
      }
      recovery: {
        save: (
          payload: SessionPayload,
          opts?: { sourcePath?: string },
        ) => Promise<{ ok: boolean; at?: number; mode?: string; files?: number; error?: string }>
        check: () => Promise<{ name: string; tracks: number; savedAt: number } | null>
        load: () => Promise<SessionFile | null>
        clear: () => Promise<{ ok: boolean }>
      }
      audio: {
        stretch: (opts: { data: Uint8Array; factor: number }) => Promise<
          { ok: true; bytes: Uint8Array; factor: number; cached: boolean } | { ok: false; error: string }
        >
        encode: (opts: {
          data: Uint8Array
          format: 'wav' | 'flac' | 'mp3' | 'ogg'
          encoder?: string
        }) => Promise<
          | { ok: true; bytes: Uint8Array; format: string; encoder?: string }
          | { ok: false; error: string }
        >
        encoders: () => Promise<{ flac: boolean; mp3: boolean; ogg: boolean; names: string[] }>
        transform: (opts: { data: Uint8Array; semitones: number; stretch: number }) => Promise<
          | { ok: true; bytes: Uint8Array; semitones: number; stretch: number; cached: boolean; engine: string }
          | { ok: false; error: string }
        >
        export: (opts: { bytes: Uint8Array; name: string; path?: string; ext?: string }) => Promise<
          { path: string; size: number } | null
        >
        exportStems: (opts: {
          files: Array<{ name: string; bytes: Uint8Array }>
          name: string
          dir?: string
          ext?: ExportContainer
        }) => Promise<{ path: string; files: number } | null>
      }
      sep: {
        check: () => Promise<SepCheck>
        models: () => Promise<{ modelDir: string }>
        run: (opts: { filePath: string; model: string }) => Promise<SepResult>
        runBytes: (opts: { data: Uint8Array; name: string; model: string }) => Promise<SepResult>
        cancel: () => Promise<boolean>
        install: (target: 'demucs' | 'audio') => Promise<{ ok: boolean; error?: string; log: string }>
        status: () => Promise<{ running: boolean; cancelRequested: boolean }>
        cacheSize: () => Promise<number>
        modelSize: () => Promise<number>
        clearCache: () => Promise<{ ok: boolean }>
        onProgress: (cb: (p: { phase: string; percent: number }) => void) => () => void
      }
      demucs: {
        check: () => Promise<{ available: boolean; python?: string; version?: string; torch?: string }>
        separate: (opts: { filePath: string; model?: string }) => Promise<
          | { ok: true; cached: boolean; stems: Array<{ stem: string; name: string; path: string; data: Uint8Array }> }
          | { ok: false; error: string }
        >
        cancel: () => Promise<boolean>
        install: (target: 'demucs' | 'audio') => Promise<{ ok: boolean; error?: string; log: string }>
        status: () => Promise<{ running: boolean; cancelRequested: boolean }>
        cacheSize: () => Promise<number>
        clearCache: () => Promise<{ ok: boolean }>
        onProgress: (cb: (p: { phase: string; percent: number }) => void) => () => void
      }
    }
  }
}
