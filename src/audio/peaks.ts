export type Peaks = {
  /** min/max pairs, length = buckets * 2, values -1..1 */
  minmax: Float32Array
  /** rms per bucket, 0..1 */
  rms: Float32Array
  buckets: number
  /** buffer length in seconds, so a trimmed clip can map its own range */
  duration: number
  /** absolute peak of the whole buffer, 0..1 */
  peak: number
}

const store = new Map<string, Peaks>()

export function getPeaks(id: string): Peaks | undefined {
  return store.get(id)
}

export function putPeaks(id: string, peaks: Peaks) {
  store.set(id, peaks)
}

/** Min/max + RMS envelope, computed once per buffer at a fixed resolution. */
export function computePeaks(buffer: AudioBuffer, buckets = 2400): Peaks {
  const chans = Math.min(2, buffer.numberOfChannels)
  const len = buffer.length
  const block = Math.max(1, Math.floor(len / buckets))
  const minmax = new Float32Array(buckets * 2)
  const rms = new Float32Array(buckets)

  const data: Float32Array[] = []
  for (let c = 0; c < chans; c++) data.push(buffer.getChannelData(c))

  for (let b = 0; b < buckets; b++) {
    const from = b * block
    const to = Math.min(len, from + block)
    let lo = 0
    let hi = 0
    let sum = 0
    let n = 0
    for (let i = from; i < to; i++) {
      let v = 0
      for (let c = 0; c < chans; c++) v += data[c][i]
      v /= chans
      if (v < lo) lo = v
      if (v > hi) hi = v
      sum += v * v
      n++
    }
    minmax[b * 2] = lo
    minmax[b * 2 + 1] = hi
    rms[b] = n ? Math.sqrt(sum / n) : 0
  }

  let peak = 0
  for (let b = 0; b < buckets; b++) {
    peak = Math.max(peak, Math.abs(minmax[b * 2]), Math.abs(minmax[b * 2 + 1]))
  }

  return { minmax, rms, buckets, duration: buffer.duration, peak }
}
