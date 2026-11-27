import { useEffect, useRef } from 'react'
import { getPeaks } from '../audio/peaks'

type Props = {
  bufferId: string
  hex: string
  width: number
  height: number
  offset: number
  duration: number
}

/**
 * The waveform is drawn from a min/max envelope plus an RMS core, so level is
 * legible as density and not only as height.
 */
export function Waveform({ bufferId, hex, width, height, offset, duration }: Props) {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const peaks = getPeaks(bufferId)
    const w = Math.max(1, Math.min(Math.round(width), 3600))
    const h = Math.max(6, Math.round(height))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)

    const g = canvas.getContext('2d')
    if (!g) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, h)
    if (!peaks) return

    const total = peaks.duration || 1
    const fromFrac = Math.max(0, offset / total)
    const toFrac = Math.min(1, (offset + duration) / total)
    const b0 = Math.floor(fromFrac * peaks.buckets)
    const b1 = Math.max(b0 + 1, Math.ceil(toFrac * peaks.buckets))
    const span = b1 - b0
    const mid = h / 2
    const half = h / 2 - 1

    // The drawing is normalised to the clip's own peak so a quiet stem still
    // shows its shape; the header carries the real peak in dB, so the eye reads
    // the form and the number tells the truth about level.
    const scale = Math.min(24, 1 / Math.max(peaks.peak, 0.004))

    g.fillStyle = hex
    g.globalAlpha = 0.42
    for (let x = 0; x < w; x++) {
      const i = b0 + Math.floor((x / w) * span)
      const lo = peaks.minmax[i * 2] || 0
      const hi = peaks.minmax[i * 2 + 1] || 0
      const top = mid - hi * half * scale
      const bottom = mid - lo * half * scale
      g.fillRect(x, top, 1, Math.max(1, bottom - top))
    }

    g.globalAlpha = 0.9
    for (let x = 0; x < w; x++) {
      const i = b0 + Math.floor((x / w) * span)
      const r = peaks.rms[i] || 0
      const amp = Math.min(1, r * 2.4 * scale) * half
      g.fillRect(x, mid - amp, 1, Math.max(1, amp * 2))
    }

    g.globalAlpha = 0.22
    g.fillStyle = hex
    g.fillRect(0, mid - 0.5, w, 1)
  }, [bufferId, hex, width, height, offset, duration])

  return <canvas ref={ref} aria-hidden="true" />
}
