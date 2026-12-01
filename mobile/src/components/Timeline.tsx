// Timeline do Mixer: régua de tempo no topo e seis lanes de 80 px alinhadas à
// faixa de canais, todas na mesma escala x (`duration → largura`), com um
// playhead vertical sobre elas. O toque/arrasto sobre a onda busca a posição
// (x → segundos); arrastar atualiza o playhead na hora e pede o seek de forma
// espaçada, e soltar confirma.

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { StemState } from '../lib/mix'
import { formatClock, rulerTicks } from '../lib/playback'
import type { SessionPeaks } from '../lib/sessions'
import { STEM_UI_ORDER, type Stem } from '../lib/stems'
import TimelineLane from './TimelineLane'

/** Intervalo mínimo entre seeks durante o arrasto, em ms. */
const SEEK_THROTTLE_MS = 90

/** Distância horizontal para considerar intenção de arrasto. */
const DRAG_THRESHOLD_PX = 6

export interface TimelineProps {
  /** Duração do material, em segundos (0 antes dos metadados). */
  durationSec: number
  /** Instante do relógio do player, em segundos. */
  currentTime: number
  /** Estado dos seis canais (para abafar mudo/solo). */
  states: Record<Stem, StemState>
  /** Envelopes de cada stem. */
  peaks: SessionPeaks
  /** Pede um seek para o instante `seconds`. */
  onSeek: (seconds: number) => void
}

/** Arrasto em andamento na timeline. */
interface DragState {
  pointerId: number
  startX: number
  startY: number
  moved: boolean
  lastSeekAt: number
  /** Retângulo da área de onda (a mesma em todas as lanes). */
  rect: DOMRect
}

export default function Timeline({
  durationSec,
  currentTime,
  states,
  peaks,
  onSeek,
}: TimelineProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [preview, setPreview] = useState<number | null>(null)

  const duration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0
  const ruler = rulerTicks(duration)
  const shown = preview ?? (Number.isFinite(currentTime) && currentTime > 0 ? currentTime : 0)
  const fraction = duration > 0 ? Math.min(1, Math.max(0, shown / duration)) : 0
  const anySolo = STEM_UI_ORDER.some((stem) => states[stem].solo)

  const timeAt = (clientX: number, rect: DOMRect): number => {
    if (duration <= 0 || rect.width <= 0) return 0
    const x = Math.min(Math.max(clientX - rect.left, 0), rect.width)
    return (x / rect.width) * duration
  }

  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const wave = rootRef.current?.querySelector<HTMLElement>('.timeline-lane-wave')
    if (!wave) return
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lastSeekAt: 0,
      rect: wave.getBoundingClientRect(),
    }
  }

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    const dx = Math.abs(event.clientX - drag.startX)
    const dy = Math.abs(event.clientY - drag.startY)
    if (!drag.moved) {
      if (dx < DRAG_THRESHOLD_PX || dx <= dy) return
      drag.moved = true
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // ponteiro já solto: o pointerup abaixo trata
      }
    }

    const seconds = timeAt(event.clientX, drag.rect)
    setPreview(seconds)
    const now = performance.now()
    if (drag.lastSeekAt === 0 || now - drag.lastSeekAt >= SEEK_THROTTLE_MS) {
      drag.lastSeekAt = now
      onSeek(seconds)
    }
  }

  const finish = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setPreview(null)
    if (drag.pointerId !== event.pointerId) return
    onSeek(timeAt(event.clientX, drag.rect))
  }

  const cancel = () => {
    dragRef.current = null
    setPreview(null)
  }

  return (
    <div
      ref={rootRef}
      className="timeline"
      role="group"
      aria-label="Linha do tempo dos stems"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={cancel}
    >
      <div className="timeline-ruler" aria-hidden="true">
        <div className="timeline-ruler-inner">
          {ruler.map((tick, index) => {
            const last = index === ruler.length - 1
            const crowded = ruler.length >= 5 && index === ruler.length - 2
            const tickFraction = duration > 0 ? tick / duration : 0
            return (
              <span
                key={tick}
                className={`timeline-tick${index === 0 ? ' first' : ''}${last ? ' last' : ''}${
                  crowded ? ' crowded' : ''
                }`}
                style={{ left: `${tickFraction * 100}%` }}
              >
                <span className="timeline-tick-label">{formatClock(tick)}</span>
              </span>
            )
          })}
        </div>
      </div>

      <div className="timeline-lanes">
        {STEM_UI_ORDER.map((stem) => (
          <TimelineLane
            key={stem}
            stem={stem}
            peaks={peaks[stem]}
            dimmed={states[stem].mute || (anySolo && !states[stem].solo)}
          />
        ))}

        {/* `span` (e não `div`) para `.timeline-lane:last-of-type` casar a
            última lane — o overlay é o único outro filho. */}
        <span className="timeline-overlay" aria-hidden="true">
          <span className="timeline-playhead" style={{ left: `${fraction * 100}%` }} />
        </span>
      </div>
    </div>
  )
}
