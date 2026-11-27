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
      readFile: (p: string) => Promise<NativeFile>
      appInfo: () => Promise<{ platform: string; version: string; electron: string; userData: string }>
      saveProject: (payload: unknown) => Promise<string | null>
      openProject: () => Promise<unknown | null>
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
