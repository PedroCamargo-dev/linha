import type { Clip, Track } from '../types'

type Loop = { enabled: boolean; start: number; end: number }

export type EngineState = {
  tracks: Track[]
  loop: Loop
  bpm: number
  beatsPerBar: number
}

type TrackNodes = {
  input: GainNode
  pan: StereoPannerNode
  analyser: AnalyserNode
}

const FADE = 0.012

export class Engine {
  ctx: AudioContext
  master: GainNode
  meter: AnalyserNode
  private nodes = new Map<string, TrackNodes>()
  private buffers = new Map<string, AudioBuffer>()
  private sources: AudioBufferSourceNode[] = []
  private clicks: AudioBufferSourceNode[] = []
  private state: EngineState = {
    tracks: [],
    loop: { enabled: false, start: 0, end: 8 },
    bpm: 120,
    beatsPerBar: 4,
  }

  playing = false
  metronome = false
  private startPos = 0
  private startCtxTime = 0
  private anchorPos = 0
  private loopTimer: number | null = null
  private metroTimer: number | null = null
  private metroNext = 0
  private clickBuffer: AudioBuffer | null = null
  private accentBuffer: AudioBuffer | null = null

  constructor() {
    const Ctor = window.AudioContext || (window as any).webkitAudioContext
    this.ctx = new Ctor({ latencyHint: 'interactive' })
    this.master = this.ctx.createGain()
    this.meter = this.ctx.createAnalyser()
    this.meter.fftSize = 1024
    this.meter.smoothingTimeConstant = 0.72
    this.master.connect(this.meter)
    this.meter.connect(this.ctx.destination)
    this.buildClicks()
  }

  /* --------------------------------------------------------- buffers */

  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(data)
  }

  putBuffer(id: string, buffer: AudioBuffer) {
    this.buffers.set(id, buffer)
  }

  getBuffer(id: string) {
    return this.buffers.get(id)
  }

  hasBuffer(id: string) {
    return this.buffers.has(id)
  }

  dropBuffer(id: string) {
    this.buffers.delete(id)
  }

  /* ----------------------------------------------------------- state */

  sync(state: EngineState) {
    const prev = this.state
    this.state = state
    const anySolo = state.tracks.some((t) => t.solo)

    for (const t of state.tracks) {
      let n = this.nodes.get(t.id)
      if (!n) {
        const input = this.ctx.createGain()
        const pan = this.ctx.createStereoPanner()
        const analyser = this.ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.6
        input.connect(pan)
        pan.connect(analyser)
        analyser.connect(this.master)
        n = { input, pan, analyser }
        this.nodes.set(t.id, n)
      }
      const audible = !t.mute && (!anySolo || t.solo)
      const target = audible ? t.volume : 0
      n.input.gain.setTargetAtTime(target, this.ctx.currentTime, 0.012)
      n.pan.pan.setTargetAtTime(t.pan, this.ctx.currentTime, 0.012)
    }

    for (const [id, n] of this.nodes) {
      if (!state.tracks.find((t) => t.id === id)) {
        n.input.disconnect()
        n.pan.disconnect()
        n.analyser.disconnect()
        this.nodes.delete(id)
      }
    }

    const clipCountChanged =
      JSON.stringify(state.tracks.map((t) => t.clips.length)) !==
      JSON.stringify(prev.tracks.map((t) => t.clips.length))

    if (this.playing && clipCountChanged) {
      const pos = this.getPosition()
      this.play(pos)
    }
  }

  trackLevel(id: string): number {
    const n = this.nodes.get(id)
    if (!n) return 0
    const arr = new Float32Array(n.analyser.fftSize)
    n.analyser.getFloatTimeDomainData(arr)
    let peak = 0
    for (let i = 0; i < arr.length; i++) {
      const v = Math.abs(arr[i])
      if (v > peak) peak = v
    }
    return peak
  }

  masterLevels(): [number, number] {
    const arr = new Float32Array(this.meter.fftSize)
    this.meter.getFloatTimeDomainData(arr)
    let l = 0
    let r = 0
    // analyser is mono-summed for metering purposes; split for look
    for (let i = 0; i < arr.length; i++) {
      const v = Math.abs(arr[i])
      if (i % 2 === 0) l = Math.max(l, v)
      else r = Math.max(r, v)
    }
    return [l, r]
  }

  /* ------------------------------------------------------- transport */

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume()
  }

  setPosition(t: number) {
    const wasPlaying = this.playing
    if (wasPlaying) this.stopSources()
    this.anchorPos = Math.max(0, t)
    if (wasPlaying) this.play(this.anchorPos)
  }

  getPosition(): number {
    if (!this.playing) return this.anchorPos
    const raw = this.startPos + (this.ctx.currentTime - this.startCtxTime)
    const { loop } = this.state
    if (loop.enabled && loop.end > loop.start && raw > loop.start) {
      const len = loop.end - loop.start
      if (raw >= loop.end) {
        return loop.start + ((raw - loop.start) % len)
      }
    }
    return Math.max(this.startPos, raw)
  }

  async play(from?: number) {
    await this.resume()
    this.clearTimers()
    this.stopSources()
    const pos = from ?? this.anchorPos
    const at = this.ctx.currentTime + 0.06
    this.playing = true
    this.startPos = pos
    this.startCtxTime = at
    this.scheduleWindow(pos, at)
    this.startLoopTimer(pos, at)
    this.startMetronome(pos, at)
  }

  stop() {
    if (!this.playing) return
    this.anchorPos = this.getPosition()
    this.playing = false
    this.clearTimers()
    const dying = this.sources.slice()
    const dyingClicks = this.clicks.slice()
    const now = this.ctx.currentTime
    this.master.gain.cancelScheduledValues(now)
    this.master.gain.setValueAtTime(this.master.gain.value, now)
    this.master.gain.linearRampToValueAtTime(0, now + FADE)
    window.setTimeout(() => {
      // only the sources that existed at stop time: a fast play() must survive
      for (const s of dying) {
        try {
          s.stop()
        } catch {
          /* already stopped */
        }
      }
      for (const c of dyingClicks) {
        try {
          c.stop()
        } catch {
          /* already stopped */
        }
      }
      this.sources = this.sources.filter((s) => !dying.includes(s))
      this.clicks = this.clicks.filter((c) => !dyingClicks.includes(c))
      this.master.gain.setValueAtTime(1, this.ctx.currentTime)
    }, FADE * 1000 + 12)
  }

  async toggle(from?: number) {
    if (this.playing) this.stop()
    else await this.play(from)
  }

  private clearTimers() {
    if (this.loopTimer != null) window.clearTimeout(this.loopTimer)
    if (this.metroTimer != null) window.clearInterval(this.metroTimer)
    this.loopTimer = null
    this.metroTimer = null
  }

  private stopSources() {
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        /* already stopped */
      }
    }
    this.sources = []
    for (const c of this.clicks) {
      try {
        c.stop()
      } catch {
        /* already stopped */
      }
    }
    this.clicks = []
  }

  private scheduleWindow(fromPos: number, atTime: number) {
    const { tracks, loop } = this.state
    const end = loop.enabled && loop.end > loop.start && fromPos < loop.end ? loop.end : Infinity

    for (const track of tracks) {
      const nodes = this.nodes.get(track.id)
      if (!nodes) continue
      for (const clip of track.clips) {
        this.scheduleClip(clip, nodes, fromPos, atTime, end)
      }
    }
  }

  private scheduleClip(
    clip: Clip,
    nodes: TrackNodes,
    fromPos: number,
    atTime: number,
    end: number,
  ) {
    const buffer = this.buffers.get(clip.bufferId)
    if (!buffer) return
    const clipEnd = clip.start + clip.duration
    if (clipEnd <= fromPos || clip.start >= end) return

    const audibleFrom = Math.max(clip.start, fromPos)
    const audibleTo = Math.min(clipEnd, end)
    const when = atTime + (audibleFrom - fromPos)
    if (when < this.ctx.currentTime - 0.02) return
    const offset = clip.offset + (audibleFrom - clip.start)
    const duration = audibleTo - audibleFrom
    if (duration <= 0) return

    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.connect(nodes.input)
    src.start(Math.max(when, this.ctx.currentTime), offset, duration)
    this.sources.push(src)
    src.onended = () => {
      this.sources = this.sources.filter((s) => s !== src)
    }
  }

  private startLoopTimer(fromPos: number, atTime: number) {
    const { loop } = this.state
    if (!loop.enabled || loop.end <= loop.start) return
    const len = loop.end - loop.start
    let endCtx = atTime + (loop.end - Math.max(fromPos, loop.start))

    const tick = () => {
      if (!this.playing) return
      if (this.ctx.currentTime > endCtx - 0.08) {
        this.scheduleWindow(loop.start, endCtx)
        endCtx += len
      }
      this.loopTimer = window.setTimeout(tick, 40)
    }
    this.loopTimer = window.setTimeout(tick, 40)
  }

  /* -------------------------------------------------------- metronome */

  private buildClicks() {
    const sr = this.ctx.sampleRate
    const make = (freq: number, gain: number) => {
      const len = Math.floor(sr * 0.045)
      const buf = this.ctx.createBuffer(1, len, sr)
      const d = buf.getChannelData(0)
      for (let i = 0; i < len; i++) {
        const t = i / sr
        const env = Math.exp(-t * 110)
        d[i] = Math.sin(2 * Math.PI * freq * t) * env * gain
      }
      return buf
    }
    this.clickBuffer = make(1180, 0.5)
    this.accentBuffer = make(1760, 0.6)
  }

  private startMetronome(fromPos: number, atTime: number) {
    if (this.metroTimer != null) window.clearInterval(this.metroTimer)
    if (!this.metronome) return
    const beat = 60 / this.state.bpm
    this.metroNext = Math.ceil(fromPos / beat) * beat
    const origin = atTime

    const tick = () => {
      if (!this.playing) return
      const lookahead = this.ctx.currentTime + 0.12
      for (;;) {
        const when = origin + (this.metroNext - fromPos)
        if (when > lookahead) break
        if (when >= this.ctx.currentTime) {
          const bar = this.state.beatsPerBar
          const idx = Math.round(this.metroNext / beat)
          const src = this.ctx.createBufferSource()
          src.buffer = idx % bar === 0 ? this.accentBuffer : this.clickBuffer
          const g = this.ctx.createGain()
          g.gain.value = 0.55
          src.connect(g).connect(this.master)
          src.start(when)
          this.clicks.push(src)
          src.onended = () => {
            this.clicks = this.clicks.filter((c) => c !== src)
          }
        }
        this.metroNext += beat
      }
    }
    this.metroTimer = window.setInterval(tick, 25)
    tick()
  }

  setMetronome(on: boolean) {
    this.metronome = on
    if (this.playing) this.startMetronome(this.getPosition(), this.ctx.currentTime)
  }

  /* -------------------------------------------------------- recording */

  async openInput(deviceId?: string): Promise<MediaStream> {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    })
  }

  /** Inputs the OS offers. Labels only appear after the first permission grant. */
  async listInputs(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return []
    const all = await navigator.mediaDevices.enumerateDevices()
    return all.filter((d) => d.kind === 'audioinput')
  }

  async decodeRecording(blob: Blob): Promise<AudioBuffer> {
    const ab = await blob.arrayBuffer()
    return this.ctx.decodeAudioData(ab)
  }
}
