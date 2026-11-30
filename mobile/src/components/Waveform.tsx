// Forma de onda de um stem na timeline do Mixer.
//
// Recebe os envelopes min/max do `peaks.json` e agrega para a largura do canvas
// (que muda com o aparelho/orientação). O desenho é normalizado pelo próprio
// pico — como no desktop — para que um stem baixo ainda mostre a forma; o
// medidor do inspetor é quem diz a intensidade real. Todas as lanes usam a
// mesma largura, então as formas ficam alinhadas no eixo do tempo. Com
// `prefers-reduced-motion`, a revelação esquerda→direita é pulada.

import { useEffect, useRef } from 'react'
import { waveformBuckets } from '../lib/share'

/** Duração da revelação inicial, em ms. */
const REVEAL_MS = 220

export interface WaveformProps {
  /** Envelopes de 100 ms do stem; vazio desenha uma linha reta. */
  peaks: Array<[number, number]>
  /** Token CSS da cor do stem, ex.: `var(--c1)`. */
  color: string
}

/** Resolve `var(--token)` para um valor de cor que o canvas aceita. */
function paintColor(canvas: HTMLCanvasElement, color: string): string {
  const token = /^var\((--[\w-]+)\)$/.exec(color.trim())
  const styles = getComputedStyle(canvas)
  if (!token) return color
  const value = styles.getPropertyValue(token[1] ?? '').trim()
  return value || styles.getPropertyValue('--chalk').trim() || 'currentColor'
}

/** Desenha os buckets; `progress` (0..1) controla a revelação. */
function paint(
  canvas: HTMLCanvasElement,
  peaks: Array<[number, number]>,
  color: string,
  progress: number,
): void {
  const width = Math.max(1, Math.round(canvas.getBoundingClientRect().width))
  const height = Math.max(8, Math.round(canvas.getBoundingClientRect().height))
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)

  const context = canvas.getContext('2d')
  if (!context) return
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.clearRect(0, 0, width, height)

  const buckets = waveformBuckets(peaks, width)
  let peak = 0
  for (const [min, max] of buckets) peak = Math.max(peak, Math.abs(min), Math.abs(max))
  const scale = peak > 0 ? 1 / peak : 0

  const mid = height / 2
  const half = Math.max(1, mid - 1)
  const visible = Math.max(1, Math.round(buckets.length * Math.min(1, Math.max(0, progress))))

  context.fillStyle = paintColor(canvas, color)
  context.globalAlpha = 0.55
  for (let x = 0; x < visible; x += 1) {
    const bucket = buckets[x]
    if (!bucket) continue
    const top = mid - bucket[1] * scale * half
    const bottom = mid - bucket[0] * scale * half
    context.fillRect(x, top, 1, Math.max(1, bottom - top))
  }

  context.globalAlpha = 0.22
  context.fillRect(0, mid - 0.5, width, 1)
}

export default function Waveform({ peaks, color }: WaveformProps) {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return

    let frame = 0
    let firstResize = true
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (reduced) {
      paint(canvas, peaks, color, 1)
    } else {
      const start = performance.now()
      const step = (now: number) => {
        const progress = Math.min(1, (now - start) / REVEAL_MS)
        paint(canvas, peaks, color, progress)
        if (progress < 1) frame = window.requestAnimationFrame(step)
      }
      frame = window.requestAnimationFrame(step)
    }

    const observer = new ResizeObserver(() => {
      if (firstResize) {
        firstResize = false
        return
      }
      paint(canvas, peaks, color, 1)
    })
    observer.observe(canvas)

    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [peaks, color])

  return <canvas ref={ref} className="timeline-waveform" aria-hidden="true" />
}
