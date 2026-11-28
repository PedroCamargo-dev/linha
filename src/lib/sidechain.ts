import type { Compressor } from '../types'

export const DEFAULT_COMPRESSOR: Compressor = {
  enabled: false,
  from: null,
  preFader: true,
  detGain: 1,
  threshold: -24,
  ratio: 4,
  attack: 0.008,
  release: 0.18,
  makeup: 0,
}

export const SIDECHAIN_NAME = 'linha-sidechain'

/**
 * A real sidechain needs a detector that is not the program: Web Audio's
 * DynamicsCompressorNode only ever measures its own input, so this is an
 * AudioWorklet with two inputs — 0 = program, 1 = detector. It runs one
 * envelope follower (attack/release), computes gain reduction from
 * threshold/ratio and applies it sample by sample. Nothing is allocated
 * inside `process`, so it is safe on the audio thread.
 */
export const SIDECHAIN_PROCESSOR = `
class LinhaSidechain extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -24, minValue: -100, maxValue: 0, automationRate: 'k-rate' },
      { name: 'ratio', defaultValue: 4, minValue: 1, maxValue: 20, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 0.008, minValue: 0.0005, maxValue: 0.5, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 0.18, minValue: 0.005, maxValue: 2, automationRate: 'k-rate' },
      { name: 'detGain', defaultValue: 1, minValue: 0, maxValue: 4, automationRate: 'k-rate' },
      { name: 'makeup', defaultValue: 1, minValue: 0.01, maxValue: 8, automationRate: 'k-rate' }
    ]
  }
  constructor() {
    super()
    this.env = 0
    this.blocks = 0
    this.minGain = 1
    // one message object reused for metering: no fresh object per report
    this.msg = { t: 'gr', db: 0 }
  }
  process(inputs, outputs, params) {
    const output = outputs[0]
    if (!output || !output.length) return true
    const frames = output[0].length
    const threshold = params.threshold[0]
    const ratio = params.ratio[0]
    const attack = Math.max(0.0005, params.attack[0])
    const release = Math.max(0.005, params.release[0])
    const detGain = params.detGain[0]
    const makeup = params.makeup[0]
    const attackCoef = Math.exp(-1 / (attack * sampleRate))
    const releaseCoef = Math.exp(-1 / (release * sampleRate))

    const program = inputs[0]
    const detector = inputs[1] && inputs[1].length ? inputs[1] : null
    const det = detector || program
    const detCh = det ? det.length : 0
    const gain = 1 - 1 / Math.max(1, ratio)

    for (let i = 0; i < frames; i++) {
      let level = 0
      for (let c = 0; c < detCh; c++) {
        const ch = det[c]
        if (!ch) continue
        const v = ch[i] < 0 ? -ch[i] : ch[i]
        if (v > level) level = v
      }
      level *= detGain
      const coef = level > this.env ? attackCoef : releaseCoef
      this.env = level + (this.env - level) * coef

      let gainDb = 0
      const db = 20 * Math.log10(this.env + 1e-9)
      if (db > threshold) gainDb = -(db - threshold) * gain
      const g = Math.pow(10, gainDb / 20) * makeup
      if (g < this.minGain) this.minGain = g

      for (let c = 0; c < output.length; c++) {
        const out = output[c]
        const src = program && program[c] ? program[c] : null
        out[i] = src ? src[i] * g : 0
      }
    }

    this.blocks += 1
    if (this.blocks % 8 === 0) {
      this.msg.db = 20 * Math.log10(this.minGain + 1e-9)
      this.port.postMessage(this.msg)
      this.minGain = 1
    }
    return true
  }
}
registerProcessor('${SIDECHAIN_NAME}', LinhaSidechain)
`

/** Standard soft-knee-less gain computer, in dB. */
export function computeGainDb(level: number, threshold: number, ratio: number): number {
  const db = 20 * Math.log10(Math.max(1e-9, level))
  if (db <= threshold) return 0
  return -(db - threshold) * (1 - 1 / Math.max(1, ratio))
}

export function sidechainValues(comp: Compressor) {
  return {
    threshold: comp.enabled ? comp.threshold : 0,
    ratio: comp.enabled ? Math.max(1, comp.ratio) : 1,
    attack: Math.max(0.0005, comp.attack),
    release: Math.max(0.005, comp.release),
    detGain: comp.enabled ? Math.max(0, comp.detGain) : 1,
    makeup: comp.enabled ? Math.pow(10, comp.makeup / 20) : 1,
  }
}

const moduleByContext = new WeakMap<BaseAudioContext, Promise<void>>()

/** Load the processor once per context (live or offline). */
export function ensureSidechainModule(ctx: BaseAudioContext): Promise<void> {
  let pending = moduleByContext.get(ctx)
  if (!pending) {
    const url = URL.createObjectURL(new Blob([SIDECHAIN_PROCESSOR], { type: 'application/javascript' }))
    pending = ctx.audioWorklet.addModule(url).then(() => {
      URL.revokeObjectURL(url)
    })
    moduleByContext.set(ctx, pending)
  }
  return pending
}

/** Create the insert node and apply the current settings. */
export function createSidechainNode(ctx: BaseAudioContext, comp: Compressor): AudioWorkletNode {
  const node = new AudioWorkletNode(ctx, SIDECHAIN_NAME, {
    numberOfInputs: 2,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
  })
  setSidechainParams(node, comp)
  return node
}

export function setSidechainParams(node: AudioWorkletNode, comp: Compressor) {
  const values = sidechainValues(comp)
  for (const [name, value] of Object.entries(values)) {
    const param = node.parameters.get(name)
    if (param) param.value = value
  }
}
