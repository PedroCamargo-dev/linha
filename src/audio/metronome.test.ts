import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Engine } from './engine'

class FakeParam {
  value = 0
  cancelScheduledValues() {}
  setValueAtTime(v: number) {
    this.value = v
  }
  linearRampToValueAtTime(v: number) {
    this.value = v
  }
  setTargetAtTime(v: number) {
    this.value = v
  }
}

class FakeNode {
  connect<T>(dest: T): T {
    return dest
  }
  disconnect() {}
}

class FakeGain extends FakeNode {
  gain = new FakeParam()
}

class FakeAnalyser extends FakeNode {
  fftSize = 1024
  smoothingTimeConstant = 0
  getFloatTimeDomainData(_arr: Float32Array) {}
}

class FakeBuffer {
  constructor(
    private frames: number,
    readonly sampleRate: number,
  ) {}
  get duration() {
    return this.frames / this.sampleRate
  }
  getChannelData(_channel: number) {
    return new Float32Array(this.frames)
  }
}

class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null
  onended: (() => void) | null = null
  starts: number[] = []
  start(when = 0) {
    this.starts.push(when)
  }
  stop() {
    this.onended?.()
  }
}

class FakeCtx {
  state = 'running'
  currentTime = 0
  sampleRate = 48000
  baseLatency = 0
  destination = new FakeNode()
  audioWorklet = { addModule: async () => {} }
  sources: FakeBufferSource[] = []
  resume = async () => {}
  createGain = () => new FakeGain()
  createAnalyser = () => new FakeAnalyser()
  createBuffer = (_channels: number, frames: number, sr: number) => new FakeBuffer(frames, sr)
  createBufferSource = () => {
    const src = new FakeBufferSource()
    this.sources.push(src)
    return src
  }
}

function makeEngine() {
  const ctx = new FakeCtx()
  ;(globalThis as unknown as { window: unknown }).window = {
    AudioContext: function () {
      return ctx
    },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  }
  return { engine: new Engine(), ctx }
}

function clickStarts(ctx: FakeCtx): number[] {
  return ctx.sources.flatMap((s) => s.starts)
}

function privateEngine(engine: Engine) {
  return engine as unknown as { metroTimer: number | null; clicks: unknown[] }
}

describe('metrônomo', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('não toca quando o metrônomo está desligado', async () => {
    const { engine, ctx } = makeEngine()

    await engine.play(0)

    expect(engine.metronome).toBe(false)
    expect(ctx.sources).toHaveLength(0)
    expect(clickStarts(ctx)).toHaveLength(0)

    engine.stop()
  })

  it('toca quando ligado antes do play', async () => {
    const { engine, ctx } = makeEngine()
    engine.setMetronome(true)

    await engine.play(0)

    expect(clickStarts(ctx).length).toBeGreaterThan(0)

    engine.stop()
  })

  it('para de verdade ao desligar durante a reprodução', async () => {
    const { engine, ctx } = makeEngine()
    engine.setMetronome(true)
    await engine.play(0)
    const before = clickStarts(ctx).length
    expect(before).toBeGreaterThan(0)

    engine.setMetronome(false)

    expect(engine.metronome).toBe(false)
    expect(privateEngine(engine).metroTimer).toBeNull()
    expect(privateEngine(engine).clicks).toHaveLength(0)
    expect(clickStarts(ctx)).toHaveLength(before)

    // nada novo pode ser agendado depois de desligar
    ctx.currentTime += 1
    vi.advanceTimersByTime(500)
    expect(clickStarts(ctx)).toHaveLength(before)

    engine.stop()
  })

  it('liga no meio do loop já na fase da passada atual', async () => {
    const { engine, ctx } = makeEngine()
    engine.sync({
      tracks: [],
      loop: { enabled: true, start: 2, end: 4.2 },
      bpm: 120,
      beatsPerBar: 4,
      tempoMap: [],
    })
    await engine.play(2)

    // já deu um wrap (2,26 s); a música está em 2,04 s da timeline
    ctx.currentTime = 2.3
    vi.advanceTimersByTime(50)
    engine.setMetronome(true)

    // o próximo batimento (2,5 s) deve soar 0,46 s depois de agora
    ctx.currentTime = 2.6
    vi.advanceTimersByTime(50)

    const starts = clickStarts(ctx)
    expect(starts.some((t) => Math.abs(t - 2.76) < 0.02)).toBe(true)
    expect(starts.some((t) => Math.abs(t - 2.56) < 0.02)).toBe(false)

    engine.stop()
  })

  it('reinicia a grade quando o BPM muda durante a reprodução', async () => {
    const { engine, ctx } = makeEngine()
    engine.setMetronome(true)
    await engine.play(0)

    engine.sync({
      tracks: [],
      loop: { enabled: false, start: 0, end: 8 },
      bpm: 100,
      beatsPerBar: 4,
      tempoMap: [],
    })

    ctx.currentTime = 1.05
    vi.advanceTimersByTime(50)

    const starts = clickStarts(ctx)
    // 100 BPM: o batimento cai em 1,2 s; a grade antiga (120) cairia em 1,0 s
    expect(starts.some((t) => Math.abs(t - 1.2) < 0.02)).toBe(true)
    expect(starts.some((t) => Math.abs(t - 1.0) < 0.02)).toBe(false)

    engine.stop()
  })

  it('volta a grade junto com o loop em vez de seguir a timeline absoluta', async () => {
    const { engine, ctx } = makeEngine()
    engine.sync({
      tracks: [],
      loop: { enabled: true, start: 2, end: 4.2 },
      bpm: 120,
      beatsPerBar: 4,
      tempoMap: [],
    })
    engine.setMetronome(true)
    await engine.play(2)

    // 2,0 s da timeline está em 0,06 s do contexto; o loop volta em 2,26 s
    ctx.currentTime = 2.3
    vi.advanceTimersByTime(50)

    const starts = clickStarts(ctx)
    // a nova passada começa em loop.start (2,0 s) no instante do wrap
    expect(starts.some((t) => Math.abs(t - 2.26) < 0.02)).toBe(true)
    // e não no próximo batimento da timeline absoluta (4,5 s -> 2,56 s)
    expect(starts.some((t) => Math.abs(t - 2.56) < 0.02)).toBe(false)

    engine.stop()
  })
})
