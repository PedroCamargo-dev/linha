// Player dos seis stems da sessão (Web Audio + <audio>).
//
// Cada stem é um `HTMLAudioElement` decodificado pelo WebView, ligado a um
// `MediaElementAudioSourceNode` → `GainNode` (volume/mute/solo) →
// `StereoPannerNode` (pan) → `AnalyserNode` (medidor) → ganho master. Os
// elementos tocam em paralelo; o primeiro stem na ordem da UI é o relógio e o
// desvio dos demais é corrigido a cada 500 ms (regra em `playback.ts`).
//
// Só o Mixer usa esta classe; o render nativo continua dono da exportação.

import { Capacitor } from '@capacitor/core'
import { effectiveGain } from './mix'
import { DRIFT_THRESHOLD_SEC, needsDriftCorrection } from './playback'
import { STEM_UI_ORDER, type Stem } from './stems'

/** Caminhos absolutos dos stems presentes na sessão. */
export type StemPaths = Partial<Record<Stem, string>>

/** Estado de mix local de um stem; o Mixer é dono dos valores. */
interface StemState {
  volume: number
  pan: number
  mute: boolean
  solo: boolean
}

/** Cadeia de sinal de um stem. */
interface Channel {
  stem: Stem
  element: HTMLAudioElement
  source: MediaElementAudioSourceNode
  gain: GainNode
  panner: StereoPannerNode
  analyser: AnalyserNode
  /** Buffer reaproveitado por `level()` (evita alocar a cada leitura). */
  samples: Float32Array<ArrayBuffer>
}

/** Intervalo da correção de deriva entre os stems. */
const DRIFT_INTERVAL_MS = 500

/** Intervalo do relógio da UI (`onTime`). */
const TIME_INTERVAL_MS = 250

/** Tempo máximo para os metadados de um stem chegarem. */
const LOAD_TIMEOUT_MS = 8000

/** Espera máxima pelo `seeked` do relógio; o seek segue mesmo sem ele. */
const SEEK_TIMEOUT_MS = 500

/** Constante de tempo do fade de ganho/pan (evita clique). */
const SMOOTHING_SEC = 0.015

/** Espera os metadados do elemento, com um teto de tempo. */
function whenMetadataReady(element: HTMLAudioElement): Promise<void> {
  return new Promise((resolve, reject) => {
    if (element.readyState >= HTMLMediaElement.HAVE_METADATA) {
      resolve()
      return
    }
    let timer = 0
    const finish = (error?: Error) => {
      window.clearTimeout(timer)
      element.removeEventListener('loadedmetadata', onLoaded)
      element.removeEventListener('error', onError)
      if (error) reject(error)
      else resolve()
    }
    const onLoaded = () => finish()
    const onError = () => finish(new Error('Não foi possível carregar um stem.'))
    timer = window.setTimeout(
      () => finish(new Error('Tempo esgotado ao carregar os stems.')),
      LOAD_TIMEOUT_MS,
    )
    element.addEventListener('loadedmetadata', onLoaded, { once: true })
    element.addEventListener('error', onError, { once: true })
  })
}

/** Grampeia um número em `[min, max]`, tolerando entrada não finita. */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(Math.max(value, min), max)
}

export class StemPlayer {
  private channels: Channel[] = []
  private clock: Channel | null = null
  private context: AudioContext | null = null
  private master: GainNode | null = null
  /** Container oculto: mantém os elementos no documento durante a reprodução. */
  private root: HTMLDivElement | null = null
  private states = new Map<Stem, StemState>()
  private listeners = new Set<(time: number) => void>()
  private driftTimer: number | null = null
  private timeTimer: number | null = null
  private seekToken = 0
  private disposed = false

  /** Cria os elementos e a cadeia de áudio; resolve quando todos têm metadados. */
  async load(paths: StemPaths): Promise<void> {
    this.dispose()
    this.disposed = false

    const context = new AudioContext()
    this.context = context
    const master = context.createGain()
    master.gain.value = 1
    master.connect(context.destination)
    this.master = master

    const root = document.createElement('div')
    root.className = 'stem-player-media'
    root.setAttribute('aria-hidden', 'true')
    document.body.appendChild(root)
    this.root = root

    const pending: Promise<void>[] = []
    for (const stem of STEM_UI_ORDER) {
      const path = paths[stem]
      if (!path) continue

      const element = document.createElement('audio')
      element.preload = 'auto'
      element.setAttribute('playsinline', 'true')
      element.dataset.stem = stem
      element.src = Capacitor.convertFileSrc(path)
      root.appendChild(element)
      pending.push(whenMetadataReady(element))

      this.states.set(stem, { volume: 1, pan: 0, mute: false, solo: false })
      this.channels.push(this.wire(context, master, stem, element))
    }

    if (this.channels.length === 0) {
      throw new Error('Nenhum stem para tocar.')
    }

    // O relógio é o primeiro stem na ordem da UI que a sessão possui.
    this.clock = this.channels[0] ?? null
    this.applyGains()

    await Promise.all(pending)
    if (this.disposed) return
    this.startTimers()
  }

  /** Monta a cadeia de um stem e a liga ao master. */
  private wire(
    context: AudioContext,
    master: GainNode,
    stem: Stem,
    element: HTMLAudioElement,
  ): Channel {
    const source = context.createMediaElementSource(element)
    const gain = context.createGain()
    const panner = context.createStereoPanner()
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048

    gain.gain.value = 1
    panner.pan.value = 0
    source.connect(gain)
    gain.connect(panner)
    panner.connect(analyser)
    analyser.connect(master)

    // Buffer com ArrayBuffer próprio: o tipo exigido por `getFloatTimeDomainData`.
    const samples = new Float32Array(new ArrayBuffer(analyser.fftSize * 4))
    return { stem, element, source, gain, panner, analyser, samples }
  }

  private startTimers(): void {
    this.driftTimer = window.setInterval(() => this.correctDrift(), DRIFT_INTERVAL_MS)
    this.timeTimer = window.setInterval(() => this.emitTime(), TIME_INTERVAL_MS)
  }

  /** Alinha ao relógio todo stem com deriva acima de 30 ms. */
  private correctDrift(): void {
    const clock = this.clock
    if (!clock) return
    const masterTime = clock.element.currentTime
    for (const channel of this.channels) {
      if (channel === clock) continue
      if (needsDriftCorrection(masterTime, channel.element.currentTime, DRIFT_THRESHOLD_SEC)) {
        channel.element.currentTime = masterTime
      }
    }
  }

  private emitTime(): void {
    if (this.listeners.size === 0) return
    const time = this.currentTime
    for (const listener of this.listeners) listener(time)
  }

  /** Retoma o `AudioContext` (gesto do usuário) e toca todos os stems. */
  async play(): Promise<void> {
    const context = this.context
    if (!context) throw new Error('Nenhum stem carregado.')
    await context.resume()
    if (this.disposed) return
    await Promise.all(this.channels.map((channel) => channel.element.play()))
  }

  pause(): void {
    for (const channel of this.channels) channel.element.pause()
    this.emitTime()
  }

  /** Move todos os stems para `seconds`, esperando o `seeked` do relógio. */
  async seek(seconds: number): Promise<void> {
    const clock = this.clock
    if (!clock) return

    const duration = this.duration
    const target = clamp(seconds, 0, duration > 0 ? duration : Math.max(0, seconds))
    const token = ++this.seekToken

    for (const channel of this.channels) channel.element.currentTime = target
    await this.waitForSeek(clock.element)
    if (this.disposed || token !== this.seekToken) return

    this.correctDrift()
    this.emitTime()
  }

  /** Resolve no `seeked` do relógio ou no teto curto, o que vier primeiro. */
  private waitForSeek(element: HTMLAudioElement): Promise<void> {
    return new Promise((resolve) => {
      let timer = 0
      const finish = () => {
        window.clearTimeout(timer)
        element.removeEventListener('seeked', finish)
        resolve()
      }
      timer = window.setTimeout(finish, SEEK_TIMEOUT_MS)
      element.addEventListener('seeked', finish, { once: true })
    })
  }

  setVolume(stem: Stem, volume: number): void {
    const state = this.states.get(stem)
    if (!state) return
    state.volume = clamp(volume, 0, 1)
    this.applyGains()
  }

  setPan(stem: Stem, pan: number): void {
    const state = this.states.get(stem)
    const channel = this.channels.find((item) => item.stem === stem)
    if (!state || !channel || !this.context) return
    state.pan = clamp(pan, -1, 1)
    channel.panner.pan.setTargetAtTime(state.pan, this.context.currentTime, SMOOTHING_SEC)
  }

  setMute(stem: Stem, mute: boolean): void {
    const state = this.states.get(stem)
    if (!state) return
    state.mute = mute
    this.applyGains()
  }

  /** O solo de qualquer stem recalcula o ganho de todos. */
  setSolo(stem: Stem, solo: boolean): void {
    const state = this.states.get(stem)
    if (!state) return
    state.solo = solo
    this.applyGains()
  }

  /** Recalcula os seis ganhos com a regra compartilhada de `mix.ts`. */
  private applyGains(): void {
    const context = this.context
    if (!context) return
    const anySolo = [...this.states.values()].some((state) => state.solo)
    for (const channel of this.channels) {
      const state = this.states.get(channel.stem)
      if (!state) continue
      const gain = effectiveGain(state, anySolo)
      channel.gain.gain.setTargetAtTime(gain, context.currentTime, SMOOTHING_SEC)
    }
  }

  /** RMS atual do stem (0 quando ausente ou em silêncio). */
  level(stem: Stem): number {
    const channel = this.channels.find((item) => item.stem === stem)
    if (!channel) return 0
    channel.analyser.getFloatTimeDomainData(channel.samples)

    let sum = 0
    for (let index = 0; index < channel.samples.length; index += 1) {
      const sample = channel.samples[index] ?? 0
      sum += sample * sample
    }
    return Math.sqrt(sum / channel.samples.length)
  }

  /** Instante do relógio, em segundos. */
  get currentTime(): number {
    const time = this.clock?.element.currentTime ?? 0
    return Number.isFinite(time) ? time : 0
  }

  /** Duração do relógio, em segundos (0 antes dos metadados). */
  get duration(): number {
    const duration = this.clock?.element.duration ?? 0
    return Number.isFinite(duration) && duration > 0 ? duration : 0
  }

  /** Assina o relógio; devolve a função para cancelar. */
  onTime(callback: (time: number) => void): () => void {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }

  /** Para tudo, solta os nós e fecha o contexto. Idempotente. */
  dispose(): void {
    this.disposed = true
    if (this.driftTimer !== null) {
      window.clearInterval(this.driftTimer)
      this.driftTimer = null
    }
    if (this.timeTimer !== null) {
      window.clearInterval(this.timeTimer)
      this.timeTimer = null
    }
    this.listeners.clear()

    for (const channel of this.channels) {
      channel.element.pause()
      channel.source.disconnect()
      channel.gain.disconnect()
      channel.panner.disconnect()
      channel.analyser.disconnect()
    }
    this.channels = []
    this.clock = null
    this.states.clear()

    this.root?.remove()
    this.root = null

    this.master?.disconnect()
    this.master = null

    const context = this.context
    this.context = null
    if (context && context.state !== 'closed') void context.close()
  }
}
