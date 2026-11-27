export type StemName = 'vocals' | 'drums' | 'bass' | 'other'

export type Clip = {
  id: string
  bufferId: string
  name: string
  /** seconds on the timeline */
  start: number
  /** seconds into the buffer */
  offset: number
  /** seconds of the buffer used */
  duration: number
  take: number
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
  loop: { enabled: boolean; start: number; end: number }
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
      saveProject: (payload: unknown) => Promise<string | null>
      openProject: () => Promise<unknown | null>
      sep: {
        check: () => Promise<SepCheck>
        models: () => Promise<{ modelDir: string }>
        run: (opts: { filePath: string; model: string }) => Promise<SepResult>
        runBytes: (opts: { data: Uint8Array; name: string; model: string }) => Promise<SepResult>
        cancel: () => Promise<boolean>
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
        cacheSize: () => Promise<number>
        clearCache: () => Promise<{ ok: boolean }>
        onProgress: (cb: (p: { phase: string; percent: number }) => void) => () => void
      }
    }
  }
}
