import type { Project, Track } from '../types'
import { scheduleAudioClip } from './clip'
import { envelopeValueAt } from './envelope'
import { ccCutoff, ccGainCurve, DEFAULT_INSTRUMENT } from './midi'
import { reaches } from './routing'
import { scheduleNote } from './synth'
import { channelGroups, clipChannelOf, layoutOf, sendPairOf } from './channels'
import { slicesFor } from './takes'
import { createSidechainNode, ensureSidechainModule, setSidechainParams } from './sidechain'

export type RenderScope = { type: 'mix' } | { type: 'track'; trackId: string }

export type RenderRequest = {
  project: Project
  buffers: Map<string, AudioBuffer>
  sampleRate: number
  /** musical length to render, in seconds (ignored when `range` is set) */
  duration: number
  /** render only this window of the timeline */
  range?: { from: number; to: number }
  /** extra audio after the last bar, for reverbs and note tails */
  tail?: number
  scope?: RenderScope
}

type Chain = {
  pre: GainNode
  gate: GainNode
  input: GainNode
  comp?: AudioWorkletNode
  pan: StereoPannerNode
  /** wide tracks merge sources by channel and pan per pair */
  merger?: ChannelMergerNode
  channels: number
}

function applyAutomation(
  param: AudioParam,
  points: Array<{ time: number; value: number; curve: 'linear' | 'hold' }>,
  fallback: number,
  from = 0,
) {
  if (!points.length) {
    param.value = fallback
    return
  }
  const sorted = [...points].sort((a, b) => a.time - b.time)
  param.setValueAtTime(envelopeValueAt(sorted, from), 0)
  for (const p of sorted) {
    if (p.time <= from) continue
    const at = p.time - from
    if (p.curve === 'hold') param.setValueAtTime(p.value, at)
    else param.linearRampToValueAtTime(p.value, at)
  }
}

/**
 * Render a project without the transport: no real-time clock, no dropouts.
 * The graph mirrors the live one — pre/gate/fader/pan, sends with a cycle
 * guard, automation, audio slices with fades, MIDI notes on the built-in synth
 * — so a bounce is what you heard, only faster.
 */
export async function renderProject(req: RenderRequest): Promise<AudioBuffer> {
  const { project, buffers, sampleRate } = req
  const scope = req.scope ?? { type: 'mix' }
  const tail = req.tail ?? 0.1
  const from = Math.max(0, req.range?.from ?? 0)
  const to = req.range ? Math.max(from, req.range.to) : Math.max(0.01, req.duration)
  const seconds = Math.max(0.01, to - from + tail)
  const projectChannels = Math.max(
    2,
    ...project.tracks
      .filter((t) => scope.type === 'mix' || t.id === scope.trackId)
      .map((t) => layoutOf(t.channels)),
  )
  const ctx = new OfflineAudioContext(projectChannels, Math.ceil(seconds * sampleRate), sampleRate)
  // the insert compressor lives in a worklet, both live and offline
  await ensureSidechainModule(ctx)

  const master = ctx.createGain()
  master.gain.value = 1
  master.connect(ctx.destination)

  const groupOf = (t: Track) => (t.group ? project.groups.find((g) => g.id === t.group) : undefined)
  const anySolo = project.tracks.some((t) => {
    const g = groupOf(t)
    return t.solo || !!g?.solo
  })

  const chains = new Map<string, Chain>()
  const rendered: Track[] = []

  for (const track of project.tracks) {
    const group = groupOf(track)
    const muted = track.mute || !!group?.mute
    const soloed = track.solo || !!group?.solo
    const audible = !muted && (!anySolo || soloed)
    const isTarget = scope.type === 'track' && scope.trackId === track.id
    // a stem of a muted channel would be a silent file; skip it
    if (scope.type === 'track' && isTarget && muted) continue
    // Every channel gets a chain even when it is not heard: it may be the
    // detector of a sidechain or the destination of a send.
    const toMaster = scope.type === 'track' ? isTarget : audible

    const channels = layoutOf(track.channels)
    const pre = ctx.createGain()
    const gate = ctx.createGain()
    const input = ctx.createGain()
    const pan = ctx.createStereoPanner()
    gate.gain.value = 1
    const volEnv = track.automation?.find((e) => e.param === 'volume')
    const panEnv = track.automation?.find((e) => e.param === 'pan')

    if (channels > 2) {
      const merger = ctx.createChannelMerger(channels)
      const splitter = ctx.createChannelSplitter(channels)
      const merged = ctx.createChannelMerger(channels)
      merger.connect(pre)
      pre.connect(gate)
      gate.connect(input)
      input.connect(splitter)
      for (const group of channelGroups(channels, track.pans, track.pan)) {
        if (group.kind === 'mono') {
          splitter.connect(merged, group.channels[0], group.channels[0])
          continue
        }
        const [left, right] = group.channels
        const pairMerge = ctx.createChannelMerger(2)
        splitter.connect(pairMerge, left, 0)
        splitter.connect(pairMerge, right, 1)
        const panner = ctx.createStereoPanner()
        panner.pan.value = group.pan
        pairMerge.connect(panner)
        const panSplit = ctx.createChannelSplitter(2)
        panner.connect(panSplit)
        panSplit.connect(merged, 0, left)
        panSplit.connect(merged, 1, right)
      }
      if (toMaster) merged.connect(master)
      applyAutomation(input.gain, volEnv?.points ?? [], track.volume, from)
      chains.set(track.id, { pre, gate, input, pan, merger, channels })
    } else {
      pre.connect(gate)
      gate.connect(input)
      // a worklet per track is expensive; only pay for it when it is on
      if (track.compressor?.enabled) {
        const comp = createSidechainNode(ctx, track.compressor)
        const makeup = ctx.createGain()
        input.connect(comp)
        comp.connect(makeup)
        makeup.connect(pan)
        chains.set(track.id, { pre, gate, input, comp, pan, channels })
      } else {
        input.connect(pan)
        chains.set(track.id, { pre, gate, input, pan, channels })
      }
      if (toMaster) pan.connect(master)
      applyAutomation(input.gain, volEnv?.points ?? [], track.volume, from)
      applyAutomation(pan.pan, panEnv?.points ?? [], track.pan, from)
    }
    rendered.push(track)
  }

  // sends, refusing any edge that would close a loop (same rule as playback)
  if (scope.type === 'mix') {
    const edges: Array<[string, string]> = []
    for (const track of rendered) {
      for (const send of track.sends ?? []) {
        if (send.to === track.id) continue
        const src = chains.get(track.id)
        const dst = chains.get(send.to)
        if (!src || !dst) continue
        if (reaches(send.to, track.id, edges)) continue
        edges.push([track.id, send.to])
        const gain = ctx.createGain()
        gain.gain.value = send.gain
        const dstChannels = dst.channels
        const source = send.preFader ? src.pre : src.input
        const pair = Math.max(0, Math.round(send.toPair ?? 0))
        if (dstChannels > 2 && pair > 0) {
          const split = ctx.createChannelSplitter(2)
          const merge = ctx.createChannelMerger(dstChannels)
          const at = sendPairOf(pair, layoutOf(dstChannels))
          source.connect(split)
          split.connect(merge, 0, at * 2)
          split.connect(merge, 1, at * 2 + 1)
          merge.connect(gain)
        } else {
          source.connect(gain)
        }
        gain.connect(dst.pre)
      }
    }
  }

  // sidechain detectors: the source's pre- or post-fader signal feeds input 1
  for (const track of rendered) {
    const chain = chains.get(track.id)
    const comp = track.compressor
    if (!chain || !comp?.enabled || !comp.from) continue
    const src = chains.get(comp.from)
    if (!src || !chain.comp) continue
    setSidechainParams(chain.comp, comp)
    ;(comp.preFader ? src.pre : src.input).connect(chain.comp, 0, 1)
  }

  for (const track of rendered) {
    const chain = chains.get(track.id)
    if (!chain) continue
    const inst = track.instrument ?? DEFAULT_INSTRUMENT
    for (const slice of slicesFor(track)) {
      const clip = slice.clip
      if (clip.kind === 'midi') {
        for (const note of clip.notes ?? []) {
          const start = clip.start + note.start
          const stop = start + note.duration
          const noteFrom = Math.max(start, slice.from, from)
          const noteTo = Math.min(stop, slice.to, to)
          if (noteTo - noteFrom <= 0.005) continue
          const gainCurve = ccGainCurve({
            cc: clip.cc,
            clipStart: clip.start,
            noteRelStart: note.start,
            noteDuration: note.duration,
            timelineFrom: from,
            ctxAt: 0,
          })
          scheduleNote(
            ctx,
            chain.merger ?? chain.pre,
            inst,
            note.pitch,
            noteFrom - from,
            noteTo - noteFrom,
            note.velocity,
            {
              gainCurve,
              cutoff: ccCutoff(clip.cc, inst.cutoff, note.start),
              destInput: chain.merger ? clipChannelOf(clip, layoutOf(chain.channels)) : 0,
            },
          )
        }
        continue
      }
      const buffer = buffers.get(clip.bufferId)
      if (!buffer) continue
      scheduleAudioClip({
        ctx,
        dest: chain.merger ?? chain.pre,
        destInput: chain.merger ? clipChannelOf(clip, layoutOf(chain.channels)) : 0,
        buffer,
        clip,
        slice,
        fromPos: from,
        atTime: 0,
        end: to,
      })
    }
  }

  return ctx.startRendering()
}

/** RMS of a time window of a rendered buffer, in dBFS. */
export function measureRange(buffer: AudioBuffer, from: number, to: number): number {
  let sum = 0
  let n = 0
  const start = Math.max(0, Math.floor(from * buffer.sampleRate))
  const end = Math.min(buffer.length, Math.ceil(to * buffer.sampleRate))
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = start; i < end; i++) {
      sum += data[i] * data[i]
      n += 1
    }
  }
  if (!n) return -Infinity
  const rms = Math.sqrt(sum / n)
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity
}

/** Peak and RMS of a rendered buffer, for the export report and for tests. */
export function measureBuffer(buffer: AudioBuffer): { peak: number; rms: number; seconds: number } {
  let peak = 0
  let sum = 0
  let n = 0
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i])
      if (v > peak) peak = v
      sum += data[i] * data[i]
      n += 1
    }
  }
  return { peak, rms: n ? Math.sqrt(sum / n) : 0, seconds: buffer.duration }
}
