import type { Clip, Instrument, TempoPoint, Track } from '../types'
import { ccCutoff, ccGainCurve, DEFAULT_INSTRUMENT } from '../lib/midi'
import { scheduleNote } from '../lib/synth'
import { slicesFor } from '../lib/takes'
import { scheduleAudioClip } from '../lib/clip'
import { reaches } from '../lib/routing'
import { envelopeValueAt } from '../lib/envelope'
import { beatTicks } from '../lib/tempo'
import { channelGroups, clipChannelOf, layoutOf, sendPairOf } from '../lib/channels'
import {
  createSidechainNode,
  DEFAULT_COMPRESSOR,
  ensureSidechainModule,
  setSidechainParams,
} from '../lib/sidechain'

type Loop = { enabled: boolean; start: number; end: number }

export type EngineState = {
  tracks: Track[]
  loop: Loop
  bpm: number
  beatsPerBar: number
  tempoMap: TempoPoint[]
}

type TrackNodes = {
  /** split point before everything: sources and pre-fader sends connect here */
  pre: GainNode
  /** mute and solo only, so an envelope can own the fader without fighting them */
  gate: GainNode
  /** fader: volume, or the volume envelope when one exists */
  input: GainNode
  /** insert compressor with a second (detector) input, when the worklet is up */
  comp?: AudioWorkletNode
  makeup?: GainNode
  /** detector source currently wired into the compressor, to avoid double connections */
  scSource?: AudioNode
  scFrom?: string | null
  scPre?: boolean
  pan: StereoPannerNode
  analyser: AnalyserNode
  /** multichannel tracks feed sources into this merger instead of `pre` */
  merger?: ChannelMergerNode
  /** downmix used for monitoring and metering a wide track */
  monitor?: GainNode
  channels?: number
}

export { envelopeValueAt } from '../lib/envelope'

type SendNode = {
  gain: GainNode
  preFader: boolean
  /** pair index when the send targets a wide destination */
  pair: number
  split?: ChannelSplitterNode
  merge?: ChannelMergerNode
}

export { reaches } from '../lib/routing'

export type Capture = {
  /** resolves with the raw take and the context time its first sample came from */
  stop: () => Promise<{ buffer: AudioBuffer; startCtxTime: number }>
  cancel: () => void
}

/**
 * Raw PCM capture through an AudioWorklet. MediaRecorder would encode to
 * webm/opus and add an unbounded pipeline delay, which is fatal when the take
 * has to sit exactly on the beat.
 */
export const CAPTURE_PROCESSOR = `
class LinhaCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.on = false
    this.batch = null
    this.fill = 0
    this.port.onmessage = (e) => {
      if (e.data === 'start') {
        this.on = true
        this.batch = new Float32Array(8192)
        this.fill = 0
        this.port.postMessage({ t: 'start', frame: currentFrame, time: currentTime })
      } else if (e.data === 'stop') {
        this.flush()
        this.on = false
        this.port.postMessage({ t: 'done' })
      }
    }
  }
  flush() {
    if (this.batch && this.fill > 0) {
      this.port.postMessage({ t: 'chunk', data: this.batch.slice(0, this.fill) })
      this.fill = 0
    }
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!this.on || !ch) return true
    let i = 0
    while (i < ch.length) {
      const room = this.batch.length - this.fill
      const take = Math.min(room, ch.length - i)
      this.batch.set(ch.subarray(i, i + take), this.fill)
      this.fill += take
      i += take
      if (this.fill === this.batch.length) this.flush()
    }
    return true
  }
}
registerProcessor('linha-capture', LinhaCapture)
`

const FADE = 0.012
/** overlap between two takes at a comp join */
const XFADE = 0.010
/** how far ahead metronome clicks are scheduled, so a busy main thread cannot drop beats */
const METRO_LOOKAHEAD = 0.25
/** beats are generated in chunks, so a long session never runs out of grid */
const METRO_CHUNK = 900

export class Engine {
  ctx: AudioContext
  master: GainNode
  meter: AnalyserNode
  private nodes = new Map<string, TrackNodes>()
  private sendNodes = new Map<string, SendNode>()
  private buffers = new Map<string, AudioBuffer>()
  private sources: AudioBufferSourceNode[] = []
  private midiSources: OscillatorNode[] = []
  /** every note the engine has scheduled, so tests can check the timing */
  private midiLog: Array<{ id: string; pitch: number; time: number; dur: number; velocity: number; gain: number }> = []
  private clicks: Array<{ src: AudioBufferSourceNode; when: number }> = []
  private state: EngineState = {
    tracks: [],
    loop: { enabled: false, start: 0, end: 8 },
    bpm: 120,
    beatsPerBar: 4,
    tempoMap: [],
  }

  playing = false
  metronome = false
  /** fired when the transport stops on its own, at the end of the arrangement */
  onEnd: (() => void) | null = null
  private startPos = 0
  private startCtxTime = 0
  private anchorPos = 0
  private loopTimer: number | null = null
  private metroTimer: number | null = null
  private endTimer: number | null = null
  /** takes in progress: the arrangement keeps rolling while a take is open */
  private captures = 0
  private metroTicks: Array<{ time: number; bar: boolean }> = []
  private metroIndex = 0
  private clickBuffer: AudioBuffer | null = null
  private accentBuffer: AudioBuffer | null = null
  private captureModule: Promise<void> | null = null
  /** one panner per stereo pair of a wide track */
  private panners = new Map<string, StereoPannerNode>()
  private sidechainLoading: Promise<void> | null = null
  private sidechainReady = false
  /** last gain reduction reported by each compressor, in dB */
  private reduction = new Map<string, number>()
  private inputStream: MediaStream | null = null
  private inputAnalyser: AnalyserNode | null = null
  private inputSource: MediaStreamAudioSourceNode | null = null
  private monitoring = false
  /** what the driver claims its capture latency is, in seconds */
  private driverLatency = 0
  /** measured input latency in seconds, subtracted when a take is placed */
  inputOffset = 0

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
    // the compressor needs its worklet before a track can use it
    void this.loadSidechain()
  }

  /* -------------------------------------------------------- sidechain */

  private loadSidechain(): Promise<void> {
    if (!this.sidechainLoading) {
      this.sidechainLoading = ensureSidechainModule(this.ctx)
        .then(() => {
          this.sidechainReady = true
          for (const [id, n] of this.nodes) if (!n.comp) this.attachCompressor(id, n)
          this.sync(this.state)
        })
        .catch((err) => {
          this.sidechainLoading = null
          console.warn('compressor indisponível:', err)
        })
    }
    return this.sidechainLoading
  }

  /** Insert the compressor between the fader and the pan, once per track. */
  private attachCompressor(id: string, n: TrackNodes) {
    if (!this.sidechainReady || n.comp) return
    const comp = createSidechainNode(this.ctx, { ...DEFAULT_COMPRESSOR })
    const makeup = this.ctx.createGain()
    n.input.disconnect(n.pan)
    n.input.connect(comp)
    comp.connect(makeup)
    makeup.connect(n.pan)
    n.comp = comp
    n.makeup = makeup
    comp.port.onmessage = (e: MessageEvent) => {
      const data = e.data as { t?: string; db?: number }
      if (data?.t === 'gr' && typeof data.db === 'number') this.reduction.set(id, data.db)
    }
  }

  private applyCompressor(track: Track, n: TrackNodes) {
    const comp = track.compressor
    if (!n.comp) return
    setSidechainParams(n.comp, comp ?? DEFAULT_COMPRESSOR)
    const desired = comp?.enabled && comp.from ? this.nodes.get(comp.from) : null
    const want = desired ? (comp!.preFader ? desired.pre : desired.input) : null
    if (want !== n.scSource) {
      try {
        if (n.scSource && n.comp) n.scSource.disconnect(n.comp)
      } catch {
        /* already gone */
      }
      if (want && n.comp) want.connect(n.comp, 0, 1)
      n.scSource = want ?? undefined
      n.scFrom = comp?.from ?? null
      n.scPre = comp?.preFader
    }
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
      const channels = layoutOf(t.channels)
      // a compressor costs a worklet per track; only insert it when it is on
      const wantComp = channels <= 2 && !!t.compressor?.enabled && this.sidechainReady
      if (n && (n.channels !== channels || !!n.comp !== wantComp)) {
        // the layout changed: rebuild this track's graph
        n.merger?.disconnect()
        n.monitor?.disconnect()
        n.pan.disconnect()
        n.analyser.disconnect()
        n.comp?.disconnect()
        n.makeup?.disconnect()
        n.pre.disconnect()
        n.gate.disconnect()
        n.input.disconnect()
        this.nodes.delete(t.id)
        n = undefined
      }
      if (!n) {
        const pre = this.ctx.createGain()
        pre.gain.value = 1
        const gate = this.ctx.createGain()
        const input = this.ctx.createGain()
        const pan = this.ctx.createStereoPanner()
        const analyser = this.ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.6

        if (channels > 2) {
          // wide track: sources are merged by channel, the fader runs at full
          // width and each stereo pair gets its own panner
          const merger = this.ctx.createChannelMerger(channels)
          const splitter = this.ctx.createChannelSplitter(channels)
          const merged = this.ctx.createChannelMerger(channels)
          const monitor = this.ctx.createGain()
          merger.connect(pre)
          pre.connect(gate)
          gate.connect(input)
          input.connect(splitter)
          for (const group of channelGroups(channels, t.pans, t.pan)) {
            if (group.kind === 'mono') {
              splitter.connect(merged, group.channels[0], group.channels[0])
              continue
            }
            // a splitter has one output per channel; a 2-channel merger rebuilds
            // the stereo pair before the panner
            const [left, right] = group.channels
            const pairMerge = this.ctx.createChannelMerger(2)
            splitter.connect(pairMerge, left, 0)
            splitter.connect(pairMerge, right, 1)
            const panner = this.ctx.createStereoPanner()
            panner.pan.value = group.pan
            pairMerge.connect(panner)
            const panSplit = this.ctx.createChannelSplitter(2)
            panner.connect(panSplit)
            panSplit.connect(merged, 0, left)
            panSplit.connect(merged, 1, right)
            this.panners.set(`${t.id}:${left / 2}`, panner)
          }
          merged.connect(monitor)
          monitor.connect(analyser)
          analyser.connect(this.master)
          // a wide track is monitored through the browser's downmix
          n = { pre, gate, input, pan, analyser, merger, monitor, channels }
          this.nodes.set(t.id, n)
        } else {
        pre.connect(gate)
        gate.connect(input)
        if (wantComp) {
          const comp = createSidechainNode(this.ctx, t.compressor ?? DEFAULT_COMPRESSOR)
          const makeup = this.ctx.createGain()
          input.connect(comp)
          comp.connect(makeup)
          makeup.connect(pan)
          n = { pre, gate, input, comp, makeup, pan, analyser }
          comp.port.onmessage = (e: MessageEvent) => {
            const data = e.data as { t?: string; db?: number }
            if (data?.t === 'gr' && typeof data.db === 'number') this.reduction.set(t.id, data.db)
          }
        } else {
          input.connect(pan)
          n = { pre, gate, input, pan, analyser }
        }
        pan.connect(analyser)
        analyser.connect(this.master)
        n.channels = channels
        this.nodes.set(t.id, n)
        }
      }
      if (n.comp) this.applyCompressor(t, n)
      const audible = !t.mute && (!anySolo || t.solo)
      n.gate.gain.setTargetAtTime(audible ? 1 : 0, this.ctx.currentTime, 0.012)

      // an envelope owns the parameter while the transport runs; otherwise the
      // static value from the channel strip applies
      const volEnv = t.automation?.find((e) => e.param === 'volume')
      const panEnv = t.automation?.find((e) => e.param === 'pan')
      const playingEnvelopes = this.playing
      if (!(volEnv && volEnv.points.length > 1 && playingEnvelopes)) {
        n.input.gain.setTargetAtTime(t.volume, this.ctx.currentTime, 0.012)
      }
      if (!(panEnv && panEnv.points.length > 1 && playingEnvelopes)) {
        n.pan.pan.setTargetAtTime(t.pan, this.ctx.currentTime, 0.012)
        if (channels > 2) {
          for (const group of channelGroups(channels, t.pans, t.pan)) {
            if (group.kind !== 'stereo') continue
            const panner = this.panners.get(`${t.id}:${group.channels[0] / 2}`)
            if (panner) panner.pan.setTargetAtTime(group.pan, this.ctx.currentTime, 0.012)
          }
        }
      }
    }

    for (const [id, n] of this.nodes) {
      if (!state.tracks.find((t) => t.id === id)) {
        n.pre.disconnect()
        n.gate.disconnect()
        n.input.disconnect()
        n.comp?.disconnect()
        n.makeup?.disconnect()
        n.pan.disconnect()
        n.merger?.disconnect()
        n.monitor?.disconnect()
        n.analyser.disconnect()
        this.nodes.delete(id)
        this.reduction.delete(id)
        for (const key of [...this.panners.keys()]) if (key.startsWith(`${id}:`)) this.panners.delete(key)
      }
    }

    this.syncSends(state)

    // an envelope edited mid-playback must take effect right away
    if (this.playing) {
      this.scheduleAutomation(this.getPosition(), this.ctx.currentTime + 0.02)
    }

    const clipCountChanged =
      JSON.stringify(state.tracks.map((t) => t.clips.length)) !==
      JSON.stringify(prev.tracks.map((t) => t.clips.length))
    // editing notes or the synth while the transport runs should be heard
    const midiChanged =
      JSON.stringify(
        state.tracks.map((t) => [t.instrument ?? null, t.clips.map((c) => c.notes ?? null)]),
      ) !==
      JSON.stringify(
        prev.tracks.map((t) => [t.instrument ?? null, t.clips.map((c) => c.notes ?? null)]),
      )
    const loopChanged =
      prev.loop.enabled !== state.loop.enabled ||
      prev.loop.start !== state.loop.start ||
      prev.loop.end !== state.loop.end
    const tempoChanged =
      prev.bpm !== state.bpm ||
      prev.beatsPerBar !== state.beatsPerBar ||
      prev.tempoMap.length !== state.tempoMap.length ||
      prev.tempoMap.some((p, i) => {
        const q = state.tempoMap[i]
        return !q || p.id !== q.id || p.time !== q.time || p.bpm !== q.bpm || p.beatsPerBar !== q.beatsPerBar
      })

    // a new tempo has to reach the click grid immediately, not on the next play
    if (this.playing && this.metronome && tempoChanged) {
      this.startMetronome(this.getPosition(), this.ctx.currentTime)
    }

    if (this.playing && (clipCountChanged || loopChanged || midiChanged)) {
      const pos = this.getPosition()
      this.play(pos)
    } else if (this.playing) {
      // editing a clip end changes where the arrangement stops
      this.armEndStop()
    }
  }

  /** Last second of audio on the timeline, or 0 for an empty session. */
  private contentEnd(): number {
    let end = 0
    for (const t of this.state.tracks) {
      for (const c of t.clips) end = Math.max(end, c.start + c.duration)
    }
    return end
  }

  /**
   * Reconcile the send graph. Edges that would close a loop are dropped, so a
   * script or a slip of the mouse cannot make the engine feed back on itself.
   */
  private syncSends(state: EngineState) {
    const now = this.ctx.currentTime
    const wanted = new Map<string, { to: string; gain: number; preFader: boolean; pair: number }>()
    const edges: Array<[string, string]> = []

    for (const t of state.tracks) {
      for (const s of t.sends ?? []) {
        if (s.to === t.id) continue
        if (!state.tracks.some((x) => x.id === s.to)) continue
        const key = `${t.id}->${s.to}`
        if (wanted.has(key)) continue
        // refuse a cycle: this edge would let the destination reach the source
        if (reaches(s.to, t.id, edges)) continue
        wanted.set(key, { to: s.to, gain: s.gain, preFader: s.preFader, pair: Math.max(0, Math.round(s.toPair ?? 0)) })
        edges.push([t.id, s.to])
      }
    }

    const drop = (node: SendNode) => {
      try {
        node.gain.disconnect()
        node.split?.disconnect()
        node.merge?.disconnect()
      } catch {
        /* already gone */
      }
    }
    for (const [key, node] of this.sendNodes) {
      if (!wanted.has(key)) {
        drop(node)
        this.sendNodes.delete(key)
      }
    }

    for (const [key, s] of wanted) {
      const [from, to] = key.split('->')
      const src = this.nodes.get(from)
      const dst = this.nodes.get(to)
      if (!src || !dst) continue
      let node = this.sendNodes.get(key)
      if (node && (node.preFader !== s.preFader || node.pair !== s.pair)) {
        drop(node)
        this.sendNodes.delete(key)
        node = undefined
      }
      if (!node) {
        const gain = this.ctx.createGain()
        gain.gain.value = s.gain
        const dstChannels = layoutOf(state.tracks.find((x) => x.id === s.to)?.channels)
        const source = s.preFader ? src.pre : src.input
        if (dstChannels > 2 && s.pair > 0) {
          // route into a specific pair of a wide destination
          const split = this.ctx.createChannelSplitter(2)
          const merge = this.ctx.createChannelMerger(dstChannels)
          const pair = sendPairOf(s.pair, dstChannels)
          source.connect(split)
          split.connect(merge, 0, pair * 2)
          split.connect(merge, 1, pair * 2 + 1)
          merge.connect(gain)
          node = { gain, preFader: s.preFader, pair: s.pair, split, merge }
        } else {
          source.connect(gain)
          node = { gain, preFader: s.preFader, pair: s.pair }
        }
        gain.connect(dst.pre)
        this.sendNodes.set(key, node)
      }
      node.gain.gain.setTargetAtTime(s.gain, now, 0.01)
    }
  }

  /** Notes scheduled since the transport last started, in timeline seconds. */
  debugMidi(since = 0): Array<{ id: string; pitch: number; time: number; dur: number; velocity: number; gain: number }> {
    return this.midiLog
      .filter((n) => n.time >= since - 1e-6)
      .map((n) => ({
        ...n,
        time: Math.round(n.time * 1000) / 1000,
        dur: Math.round(n.dur * 1000) / 1000,
      }))
  }

  clearMidiLog() {
    this.midiLog = []
  }

  debugSegments(trackId: string): Array<{ clip: string; from: number; to: number }> {
    const track = this.state.tracks.find((t) => t.id === trackId)
    if (!track) return []
    return this.slicesFor(track).map((s) => ({
      clip: s.clip.name + '#' + s.clip.take,
      from: Math.round(s.from * 1000) / 1000,
      to: Math.round(s.to * 1000) / 1000,
    }))
  }

  debugTransport() {
    return {
      playing: this.playing,
      startPos: this.startPos,
      startCtxTime: this.startCtxTime,
      now: this.ctx.currentTime,
    }
  }

  /** gain reduction currently reported by a track's compressor, in dB */
  trackCompression(id: string): { enabled: boolean; from: string | null; reductionDb: number } | null {
    const track = this.state.tracks.find((t) => t.id === id)
    if (!track) return null
    return {
      enabled: !!track.compressor?.enabled,
      from: track.compressor?.from ?? null,
      reductionDb: this.reduction.get(id) ?? 0,
    }
  }

  /** live values of a track's parameters, for testing and for the UI later */
  debugParams(id: string): { gain: number; pan: number; gate: number } | null {
    const n = this.nodes.get(id)
    if (!n) return null
    return { gain: n.input.gain.value, pan: n.pan.pan.value, gate: n.gate.gain.value }
  }

  /** level arriving at a track's fader, sends included */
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

  /** Clicks for `beats` beats, no playback, then resolves. */
  async countIn(beats: number): Promise<void> {
    await this.resume()
    const beat = 60 / this.state.bpm
    const at = this.ctx.currentTime + 0.08
    for (let i = 0; i < beats; i++) {
      const src = this.ctx.createBufferSource()
      src.buffer = i === 0 ? this.accentBuffer : this.clickBuffer
      const g = this.ctx.createGain()
      g.gain.value = 0.7
      src.connect(g).connect(this.master)
      src.start(at + i * beat)
    }
    await new Promise((r) => window.setTimeout(r, (beats * beat + 0.08) * 1000))
  }

  async play(from?: number) {
    await this.resume()
    this.clearTimers()
    this.stopSources()
    this.midiLog = []
    const pos = from ?? this.anchorPos
    const at = this.ctx.currentTime + 0.06
    this.playing = true
    this.startPos = pos
    this.startCtxTime = at
    this.scheduleWindow(pos, at)
    this.scheduleAutomation(pos, at)
    this.startLoopTimer(pos, at)
    if (this.metronome) this.startMetronome(pos, at)
    this.armEndStop()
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
    this.restoreStaticParams()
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
          c.src.stop()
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

  /** hand the fader and pan back to their static values after a stop */
  private restoreStaticParams() {
    const now = this.ctx.currentTime
    for (const track of this.state.tracks) {
      const n = this.nodes.get(track.id)
      if (!n) continue
      n.input.gain.cancelScheduledValues(now)
      n.input.gain.setTargetAtTime(track.volume, now, 0.02)
      n.pan.pan.cancelScheduledValues(now)
      n.pan.pan.setTargetAtTime(track.pan, now, 0.02)
    }
  }

  private clearTimers() {
    if (this.loopTimer != null) window.clearTimeout(this.loopTimer)
    if (this.metroTimer != null) window.clearInterval(this.metroTimer)
    if (this.endTimer != null) window.clearTimeout(this.endTimer)
    this.loopTimer = null
    this.metroTimer = null
    this.endTimer = null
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
    for (const o of this.midiSources) {
      try {
        o.stop()
      } catch {
        /* already stopped */
      }
    }
    this.midiSources = []
    for (const c of this.clicks) {
      try {
        c.src.stop()
      } catch {
        /* already stopped */
      }
    }
    this.clicks = []
  }

  /**
   * Write the envelopes onto the AudioParams with sample-accurate scheduling.
   * Called on play and whenever the project changes mid-playback.
   */
  scheduleAutomation(fromPos: number, atTime: number) {
    const { tracks, loop } = this.state
    const end = loop.enabled && loop.end > loop.start && fromPos < loop.end ? loop.end : Infinity

    for (const track of tracks) {
      const nodes = this.nodes.get(track.id)
      if (!nodes) continue
      for (const env of track.automation ?? []) {
        if (env.points.length < 2) continue
        const param = env.param === 'volume' ? nodes.input.gain : nodes.pan.pan
        const sorted = [...env.points].sort((a, b) => a.time - b.time)
        const now = Math.max(atTime, this.ctx.currentTime)
        param.cancelScheduledValues(now)
        param.setValueAtTime(envelopeValueAt(sorted, fromPos), now)
        for (const p of sorted) {
          if (p.time <= fromPos || p.time > end) continue
          const when = atTime + (p.time - fromPos)
          if (when <= now) continue
          if (p.curve === 'hold') param.setValueAtTime(p.value, when)
          else param.linearRampToValueAtTime(p.value, when)
        }
      }
    }
  }

  /**
   * Which take is heard where. Two clips overlap as takes of the same passage
   * only when they share the span: the highest take wins, the others are muted
   * and become alternatives for comping. Clips that do not overlap (a MIDI
   * part next to an audio take) all play, and a comp region overrides both.
   */
  private slicesFor(track: Track) {
    return slicesFor(track, XFADE)
  }

  private scheduleClip(
    clip: Clip,
    nodes: TrackNodes,
    fromPos: number,
    atTime: number,
    end: number,
    slice?: { from: number; to: number; compStart: boolean; compEnd: boolean },
  ) {
    const buffer = this.buffers.get(clip.bufferId)
    if (!buffer) return
    const src = scheduleAudioClip({
      ctx: this.ctx,
      dest: nodes.merger ?? nodes.pre,
      destInput: nodes.merger ? clipChannelOf(clip, layoutOf(nodes.channels)) : 0,
      buffer,
      clip,
      slice,
      fromPos,
      atTime,
      end,
    })
    if (!src) return
    this.sources.push(src)
    src.onended = () => {
      this.sources = this.sources.filter((s) => s !== src)
    }
  }

  private scheduleWindow(fromPos: number, atTime: number) {
    const { tracks, loop } = this.state
    const end = loop.enabled && loop.end > loop.start && fromPos < loop.end ? loop.end : Infinity

    for (const track of tracks) {
      const nodes = this.nodes.get(track.id)
      if (!nodes) continue
      for (const slice of this.slicesFor(track)) {
        if (slice.clip.kind === 'midi') {
          this.scheduleMidiClip(track, slice, nodes, fromPos, atTime, end)
        } else {
          this.scheduleClip(slice.clip, nodes, fromPos, atTime, end, slice)
        }
      }
    }
  }

  /**
   * A MIDI clip is a list of notes in clip time. Notes are rescheduled with the
   * same lookahead and loop handling as audio, and every note gets its own
   * oscillator, so a chord is genuinely polyphonic.
   */
  private scheduleMidiClip(
    track: Track,
    slice: { clip: Clip; from: number; to: number },
    nodes: TrackNodes,
    fromPos: number,
    atTime: number,
    end: number,
  ) {
    const clip = slice.clip
    const inst = track.instrument ?? DEFAULT_INSTRUMENT
    const audibleFrom = Math.max(slice.from, fromPos)
    const audibleTo = Math.min(slice.to, end)
    if (audibleTo <= audibleFrom) return

    for (const note of clip.notes ?? []) {
      const noteStart = clip.start + note.start
      const noteEnd = noteStart + note.duration
      if (noteEnd <= audibleFrom + 1e-6 || noteStart >= audibleTo - 1e-6) continue
      const from = Math.max(noteStart, audibleFrom)
      const to = Math.min(noteEnd, audibleTo)
      const at = atTime + (from - fromPos)
      if (at < this.ctx.currentTime - 0.02) continue
      const dur = to - from
      if (dur <= 0.005) continue
      const gainCurve = ccGainCurve({
        cc: clip.cc,
        clipStart: clip.start,
        noteRelStart: note.start,
        noteDuration: note.duration,
        timelineFrom: fromPos,
        ctxAt: atTime,
      })
      const cutoff = ccCutoff(clip.cc, inst.cutoff, note.start)
      this.playNote(note.pitch, at, dur, note.velocity, inst, nodes, {
        gainCurve,
        cutoff,
        destInput: nodes.merger ? clipChannelOf(clip, layoutOf(nodes.channels)) : 0,
      })
      this.midiLog.push({
        id: note.id,
        pitch: note.pitch,
        time: from,
        dur,
        velocity: note.velocity,
        gain: gainCurve.length ? gainCurve[0].value : 1,
      })
      if (this.midiLog.length > 512) this.midiLog.splice(0, this.midiLog.length - 512)
    }
  }

  /** One oscillator with an attack/release envelope and a low-pass, per note. */
  private playNote(
    pitch: number,
    at: number,
    dur: number,
    velocity: number,
    inst: Instrument,
    nodes: TrackNodes,
    opts: {
      gainCurve?: Array<{ time: number; value: number }>
      cutoff?: number
      destInput?: number
    } = {},
  ) {
    const { osc, gain, filter } = scheduleNote(
      this.ctx,
      nodes.merger ?? nodes.pre,
      inst,
      pitch,
      at,
      dur,
      velocity,
      opts,
    )
    this.midiSources.push(osc)
    osc.onended = () => {
      try {
        osc.disconnect()
        filter.disconnect()
        gain.disconnect()
      } catch {
        /* already gone */
      }
      this.midiSources = this.midiSources.filter((o) => o !== osc)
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
        // the music jumps back to loop.start: the click grid must jump with it
        if (this.metronome) this.startMetronome(loop.start, endCtx, endCtx)
        endCtx += len
      }
      this.loopTimer = window.setTimeout(tick, 40)
    }
    this.loopTimer = window.setTimeout(tick, 40)
  }

  /**
   * Stop by itself at the last sample of the arrangement. With a loop region
   * on, playback is meant to be endless; with a take open, the take can run
   * past the last clip and must not cut the transport.
   */
  private armEndStop() {
    if (this.endTimer != null) window.clearTimeout(this.endTimer)
    this.endTimer = null
    if (!this.playing || this.captures > 0) return
    const { loop } = this.state
    if (loop.enabled && loop.end > loop.start) return
    const end = this.contentEnd()
    if (end <= 0) return

    const raw = this.startPos + (this.ctx.currentTime - this.startCtxTime)
    const dueMs = Math.max(0, (end - raw) * 1000)
    this.endTimer = window.setTimeout(() => {
      this.endTimer = null
      if (!this.playing || this.captures > 0) return
      this.stop()
      this.anchorPos = end
      this.onEnd?.()
    }, dueMs)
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

  private startMetronome(fromPos: number, atTime: number, keepBefore = -Infinity) {
    if (this.metroTimer != null) window.clearInterval(this.metroTimer)
    this.metroTimer = null
    // at a loop wrap, keep the tail of the pass that is ending and replace
    // only the clicks scheduled at or after the wrap
    for (const c of this.clicks) {
      if (c.when < keepBefore - 1e-6) continue
      try {
        c.src.stop()
      } catch {
        /* already stopped */
      }
    }
    this.clicks = this.clicks.filter((c) => c.when < keepBefore - 1e-6)
    if (!this.metronome) {
      this.metroTicks = []
      this.metroIndex = 0
      return
    }

    const origin = atTime - fromPos
    this.metroTicks = beatTicks(this.state, fromPos, fromPos + METRO_CHUNK).map((t) => ({ time: t.time, bar: t.bar }))
    this.metroIndex = 0

    const extend = (): boolean => {
      const last = this.metroTicks[this.metroTicks.length - 1]
      if (!last) return false
      const next = beatTicks(this.state, last.time + 1e-4, last.time + METRO_CHUNK)
      if (!next.length) return false
      this.metroTicks = next.map((t) => ({ time: t.time, bar: t.bar }))
      this.metroIndex = 0
      return true
    }

    const tick = () => {
      if (!this.playing || !this.metronome) return
      const horizon = this.ctx.currentTime + METRO_LOOKAHEAD
      for (;;) {
        if (this.metroIndex >= this.metroTicks.length && !extend()) break
        const beat = this.metroTicks[this.metroIndex]
        if (!beat) break
        const when = origin + beat.time
        if (when > horizon) break
        this.metroIndex += 1
        if (when < this.ctx.currentTime - 0.05) continue
        const src = this.ctx.createBufferSource()
        src.buffer = beat.bar ? this.accentBuffer : this.clickBuffer
        const g = this.ctx.createGain()
        g.gain.value = 0.55
        src.connect(g).connect(this.master)
        src.start(when)
        this.clicks.push({ src, when })
        src.onended = () => {
          this.clicks = this.clicks.filter((c) => c.src !== src)
        }
      }
    }
    this.metroTimer = window.setInterval(tick, 25)
    tick()
  }

  private stopMetronome() {
    if (this.metroTimer != null) window.clearInterval(this.metroTimer)
    this.metroTimer = null
    for (const c of this.clicks) {
      try {
        c.src.stop()
      } catch {
        /* already stopped */
      }
    }
    this.clicks = []
    this.metroTicks = []
    this.metroIndex = 0
  }

  /** Beat positions a metronome would play, for tests and for the ruler. */
  debugBeats(from: number, until: number): Array<{ time: number; bar: boolean }> {
    return beatTicks(this.state, from, until).map((t) => ({
      time: Math.round(t.time * 1000) / 1000,
      bar: t.bar,
    }))
  }

  setMetronome(on: boolean) {
    this.metronome = on
    if (!on) {
      this.stopMetronome()
      return
    }
    if (this.playing) this.startMetronome(this.getPosition(), this.ctx.currentTime)
  }

  /* -------------------------------------------------------- recording */

  private loadCaptureModule(): Promise<void> {
    if (!this.captureModule) {
      const url = URL.createObjectURL(new Blob([CAPTURE_PROCESSOR], { type: 'application/javascript' }))
      this.captureModule = this.ctx.audioWorklet.addModule(url).catch((err) => {
        this.captureModule = null
        throw err
      })
    }
    return this.captureModule
  }

  /** Timeline position that corresponds to a given AudioContext timestamp. */
  positionAt(ctxTime: number): number {
    if (!this.playing) return this.anchorPos
    const raw = this.startPos + (ctxTime - this.startCtxTime)
    const { loop } = this.state
    if (loop.enabled && loop.end > loop.start && raw > loop.start) {
      const len = loop.end - loop.start
      if (raw >= loop.end) return loop.start + ((raw - loop.start) % len)
    }
    return Math.max(0, raw)
  }

  async startCapture(deviceId?: string): Promise<Capture> {
    await this.resume()
    await this.loadCaptureModule()
    const stream = await this.openInput(deviceId)
    const source = this.ctx.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(this.ctx, 'linha-capture')
    const sink = this.ctx.createGain()
    sink.gain.value = 0
    source.connect(node)
    node.connect(sink)
    sink.connect(this.ctx.destination)

    const chunks: Float32Array[] = []
    let startFrame = 0
    let startTime = 0
    let finished = false
    let resolveDone: (() => void) | null = null
    const done = new Promise<void>((res) => {
      resolveDone = res
    })

    node.port.onmessage = (e) => {
      const m = e.data
      if (m.t === 'start') {
        startFrame = m.frame
        if (typeof m.time === 'number' && m.time > 0) startTime = m.time
      }
      else if (m.t === 'chunk') chunks.push(m.data)
      else if (m.t === 'done') {
        finished = true
        resolveDone?.()
      }
    }

    const teardown = () => {
      try {
        node.port.postMessage('stop')
      } catch {
        /* already gone */
      }
      window.setTimeout(() => {
        stream.getTracks().forEach((t) => t.stop())
        try {
          source.disconnect()
          node.disconnect()
          sink.disconnect()
        } catch {
          /* already gone */
        }
      }, 120)
    }

    node.port.postMessage('start')
    this.captures += 1
    if (this.endTimer != null) window.clearTimeout(this.endTimer)
    this.endTimer = null

    let released = false
    const release = () => {
      if (released) return
      released = true
      this.captures = Math.max(0, this.captures - 1)
      if (this.captures === 0) this.armEndStop()
    }

    return {
      stop: async () => {
        try {
          if (!finished) {
            teardown()
            await done
          } else {
            teardown()
          }
          const total = chunks.reduce((n, c) => n + c.length, 0)
          const buffer = this.ctx.createBuffer(1, Math.max(1, total), this.ctx.sampleRate)
          const dst = buffer.getChannelData(0)
          let offset = 0
          for (const c of chunks) {
            dst.set(c, offset)
            offset += c.length
          }
          // currentFrame has been unreliable in this Chromium; currentTime is the
        // same instant in seconds, and the buffer length is the last resort
        const derived =
          startTime > 0
            ? startTime
            : startFrame > 0
              ? startFrame / this.ctx.sampleRate
              : this.ctx.currentTime - buffer.duration
        return { buffer, startCtxTime: derived }
        } finally {
          release()
        }
      },
      cancel: () => {
        teardown()
        release()
      },
    }
  }

  /**
   * Loopback measurement: play three clicks, record them back through the
   * input, and report the delay between the scheduled click and the sample
   * that carries it. That number is the round trip (output + air + input),
   * which is what has to be subtracted from a take.
   */
  async calibrateInput(deviceId?: string): Promise<{ ms: number; peak: number; confident: boolean }> {
    await this.resume()
    const capture = await this.startCapture(deviceId)
    await new Promise((r) => window.setTimeout(r, 140))
    const clickAt = this.ctx.currentTime + 0.02
    for (let i = 0; i < 3; i++) this.playCalibrationClick(clickAt + i * 0.1, 0.95)
    await new Promise((r) => window.setTimeout(r, 520))
    const { buffer, startCtxTime } = await capture.stop()

    const data = buffer.getChannelData(0)
    const sr = this.ctx.sampleRate
    const win = Math.max(1, Math.round(sr * 0.005))
    const windows = Math.floor(data.length / win)
    if (windows < 8) return { ms: 0, peak: 0, confident: false }

    // Energy envelope, then a transient that stands out from the median floor.
    // A steady tone or room noise has no such onset, so it cannot be mistaken
    // for the click.
    const rms = new Float32Array(windows)
    let peak = 0
    for (let w = 0; w < windows; w++) {
      let sum = 0
      for (let i = 0; i < win; i++) {
        const v = data[w * win + i]
        sum += v * v
        peak = Math.max(peak, Math.abs(v))
      }
      rms[w] = Math.sqrt(sum / win)
    }
    const sorted = Array.from(rms).sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)] || 0
    const loudest = sorted[sorted.length - 1] || 0

    let onset = -1
    for (let w = 0; w < windows; w++) {
      if (rms[w] > Math.max(median * 8, loudest * 0.35) && rms[w] > 0.004) {
        onset = w
        break
      }
    }
    if (onset < 0) return { ms: 0, peak, confident: false }

    // walk back to the first sample of the transient, inside the click window
    let first = onset * win
    for (let i = onset * win; i < Math.min(data.length, (onset + 1) * win * 2); i++) {
      if (Math.abs(data[i]) > peak * 0.25) {
        first = i
        break
      }
    }

    // The onset has to actually look like the click, not just any transient:
    // correlate with the reference click around the detected sample.
    const ref = this.accentBuffer
    let best = -1
    let bestAt = first
    if (ref) {
      const refData = ref.getChannelData(0)
      const span = Math.min(refData.length, Math.round(sr * 0.03))
      let dr = 0
      for (let i = 0; i < span; i++) dr += refData[i] * refData[i]
      const search = Math.round(sr * 0.004)
      for (let d = -search; d <= search; d += 2) {
        const at = first + d
        if (at < 0 || at + span > data.length) continue
        let num = 0
        let dx = 0
        for (let i = 0; i < span; i++) {
          const v = data[at + i]
          num += v * refData[i]
          dx += v * v
        }
        const corr = num / Math.sqrt(dx * dr + 1e-12)
        if (corr > best) {
          best = corr
          bestAt = at
        }
      }
    }

    const heardAt = startCtxTime + bestAt / sr
    const ms = (heardAt - clickAt) * 1000
    const plausivel = ms > 0 && ms < 260
    return {
      ms: Math.max(0, Math.round(ms * 10) / 10),
      peak,
      confident: best >= 0.35 && plausivel,
    }
  }

  private playCalibrationClick(at: number, gain = 0.9) {
    const src = this.ctx.createBufferSource()
    src.buffer = this.accentBuffer
    const g = this.ctx.createGain()
    g.gain.value = gain
    src.connect(g).connect(this.master)
    src.start(Math.max(at, this.ctx.currentTime + 0.01))
  }

  /** Open (or reuse) the input just to meter it while a channel is armed. */
  async openInputMonitor(deviceId?: string): Promise<void> {
    await this.resume()
    if (this.inputStream) return
    const stream = await this.openInput(deviceId)
    const source = this.ctx.createMediaStreamSource(stream)
    const analyser = this.ctx.createAnalyser()
    analyser.fftSize = 512
    analyser.smoothingTimeConstant = 0.4
    source.connect(analyser)
    this.inputStream = stream
    this.inputSource = source
    this.inputAnalyser = analyser
    const settings = stream.getAudioTracks()[0]?.getSettings?.() as { latency?: number } | undefined
    this.driverLatency = typeof settings?.latency === 'number' ? settings.latency : 0
    if (this.monitoring) source.connect(this.master)
  }

  closeInputMonitor(): void {
    if (this.inputSource) {
      try {
        this.inputSource.disconnect()
      } catch {
        /* already gone */
      }
    }
    this.inputStream?.getTracks().forEach((t) => t.stop())
    this.inputStream = null
    this.inputSource = null
    this.inputAnalyser = null
  }

  setInputMonitoring(on: boolean): void {
    this.monitoring = on
    if (!this.inputSource) return
    if (on) {
      try {
        this.inputSource.connect(this.master)
      } catch {
        /* already connected */
      }
    } else {
      try {
        this.inputSource.disconnect(this.master)
      } catch {
        /* already disconnected */
      }
    }
  }

  inputLevel(): number {
    if (!this.inputAnalyser) return 0
    const arr = new Float32Array(this.inputAnalyser.fftSize)
    this.inputAnalyser.getFloatTimeDomainData(arr)
    let peak = 0
    for (let i = 0; i < arr.length; i++) peak = Math.max(peak, Math.abs(arr[i]))
    return peak
  }

  get hasInputMonitor(): boolean {
    return !!this.inputStream
  }

  /** Driver-reported capture latency in ms, or 0 when the driver hides it. */
  inputLatencyEstimate(): number {
    return Math.round(this.driverLatency * 1000 * 10) / 10
  }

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
