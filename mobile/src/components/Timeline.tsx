// Timeline compartilhada do Mixer (adaptação mobile da coluna de patch +
// timeline do desktop): régua de tempo no topo, seis lanes empilhadas em
// `STEM_UI_ORDER` com a mesma escala x (`duration → largura`), playhead
// vertical sobre todas elas e o inspetor da lane selecionada embaixo.
//
// O toque/arrasto na timeline busca a posição (x → segundos). Arrastar atualiza
// o playhead na hora e pede o seek de forma espaçada; soltar confirma. O slider
// do TransportBar continua sendo a alternativa por teclado.

import { Share2 } from 'lucide-react'
import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import type { StemState } from '../lib/mix'
import { formatClock, rulerTicks } from '../lib/playback'
import type { SessionPeaks } from '../lib/sessions'
import { isStem, STEM_COLOR, STEM_LABEL, STEM_UI_ORDER, type Stem } from '../lib/stems'
import Icon from './Icon'
import TimelineLane from './TimelineLane'

/** Intervalo mínimo entre seeks durante o arrasto, em ms. */
const SEEK_THROTTLE_MS = 90

/** Distância horizontal para considerar intenção de arrasto. */
const DRAG_THRESHOLD_PX = 6

/** Piso e teto do medidor em dBFS. */
const METER_FLOOR_DB = -48

export interface TimelineProps {
  /** Duração do material, em segundos (0 antes dos metadados). */
  durationSec: number
  /** Instante do relógio do player, em segundos. */
  currentTime: number
  /** Estado dos seis canais. */
  states: Record<Stem, StemState>
  /** Envelopes de cada stem. */
  peaks: SessionPeaks
  /** Lane aberta no inspetor. */
  selected: Stem
  /** Abre uma lane no inspetor. */
  onSelect: (stem: Stem) => void
  /** Aplica um patch no canal; o Mixer repassa ao player na hora. */
  onChange: (stem: Stem, patch: Partial<StemState>) => void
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

/** Volume como dB, com o vocabulário do desktop (`0.0`, `−6.0`, `−∞`). */
function formatGain(volume: number): string {
  if (!Number.isFinite(volume) || volume <= 0.0001) return '−∞'
  const db = Math.round(20 * Math.log10(volume) * 10) / 10
  if (db === 0) return '0.0'
  return `${db > 0 ? '+' : '−'}${Math.abs(db).toFixed(1)}`
}

/** Rótulo do inspetor: `0,0 dB` / `−6,0 dB` / `−∞` (pt-BR). */
function formatGainLabel(volume: number): string {
  const gain = formatGain(volume)
  if (gain === '−∞') return gain
  return `${gain.replace('.', ',')} dB`
}

/** Pan curto do desktop: `C`, `L50`, `R100`. */
function formatPan(pan: number): string {
  if (!Number.isFinite(pan) || Math.abs(pan) < 0.02) return 'C'
  return `${pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(pan) * 100)}`
}

/** Pan do inspetor com espaço: `C`, `L 50`, `R 100`. */
function formatPanLabel(pan: number): string {
  const short = formatPan(pan)
  return short === 'C' ? short : `${short[0]} ${short.slice(1)}`
}

/** Converte o RMS do analyser em 0..1 para a barra do medidor. */
function meterFraction(level: number): number {
  if (!Number.isFinite(level) || level <= 0) return 0
  const db = 20 * Math.log10(level)
  return Math.min(1, Math.max(0, (db - METER_FLOOR_DB) / -METER_FLOOR_DB))
}

export default function Timeline({
  durationSec,
  currentTime,
  states,
  peaks,
  selected,
  onSelect,
  onChange,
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
    const target = event.target as HTMLElement
    // M/S e outros botões cuidam do próprio gesto.
    if (target.closest('button')) return

    const lane = target.closest<HTMLElement>('.timeline-lane')
    const stem = lane?.dataset.stem
    if (stem && isStem(stem)) onSelect(stem)

    const wave = rootRef.current?.querySelector<HTMLElement>('.timeline-lane-wave')
    if (!wave) return
    const rect = wave.getBoundingClientRect()
    // Toque na faixa de patch só seleciona a lane.
    if (event.clientX < rect.left - 1 || event.clientX > rect.right + 1) return

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lastSeekAt: 0,
      rect,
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
        <span className="timeline-ruler-pad" />
        <div className="timeline-ruler-scale">
          <div className="timeline-ruler-inner">
            {ruler.map((tick, index) => {
              const last = index === ruler.length - 1
              const fraction = duration > 0 ? tick / duration : 0
              return (
                <span
                  key={tick}
                  className={`timeline-tick${index === 0 ? ' first' : ''}${last ? ' last' : ''}`}
                  style={{ left: `${fraction * 100}%` }}
                >
                  {formatClock(tick)}
                </span>
              )
            })}
          </div>
        </div>
      </div>

      <div className="timeline-lanes">
        {STEM_UI_ORDER.map((stem) => (
          <TimelineLane
            key={stem}
            stem={stem}
            state={states[stem]}
            peaks={peaks[stem]}
            selected={selected === stem}
            dimmed={states[stem].mute || (anySolo && !states[stem].solo)}
            onSelect={() => onSelect(stem)}
            onChange={(patch) => onChange(stem, patch)}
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

export interface LaneInspectorProps {
  stem: Stem
  state: StemState
  /** RMS pós-fader de `StemPlayer.level(stem)`, 0..1. */
  level: number
  /** Compartilhamento deste stem em andamento. */
  sharing: boolean
  /** Desabilita o compartilhamento (outra folha está aberta). */
  disabled?: boolean
  onChange: (patch: Partial<StemState>) => void
  onShare: () => void
}

/** Inspetor compacto da lane selecionada: volume, pan, nível e compartilhar. */
export function LaneInspector({
  stem,
  state,
  level,
  sharing,
  disabled = false,
  onChange,
  onShare,
}: LaneInspectorProps) {
  const label = STEM_LABEL[stem]
  const percent = Math.round(meterFraction(level) * 100)

  return (
    <section
      className="lane-inspector"
      aria-label={`Inspetor de ${label}`}
      style={{ '--k': STEM_COLOR[stem] } as CSSProperties}
    >
      <div className="lane-inspector-head">
        <i className="timeline-chip" aria-hidden="true" />
        <h2 className="lane-inspector-name">{label}</h2>
      </div>

      <label className="lane-inspector-row">
        <span className="lane-inspector-label">Vol</span>
        <input
          className="lane-slider"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={state.volume}
          onChange={(event) => onChange({ volume: Number(event.currentTarget.value) })}
          aria-label={`Volume de ${label}`}
          aria-valuetext={`${formatGain(state.volume)} decibéis`}
        />
        <span className="lane-inspector-value mono">{formatGainLabel(state.volume)}</span>
      </label>

      <label className="lane-inspector-row">
        <span className="lane-inspector-label">Pan</span>
        <input
          className="lane-slider"
          type="range"
          min={-1}
          max={1}
          step={0.01}
          value={state.pan}
          onChange={(event) => onChange({ pan: Number(event.currentTarget.value) })}
          aria-label={`Panorama de ${label}`}
          aria-valuetext={formatPan(state.pan)}
        />
        <span className="lane-inspector-value mono">{formatPanLabel(state.pan)}</span>
      </label>

      <div className="lane-inspector-level">
        <span className="lane-inspector-label">Nível</span>
        <div
          className="lane-meter"
          role="meter"
          aria-label={`Nível de ${label}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span className="lane-meter-fill" style={{ width: `${percent}%` }} />
        </div>
      </div>

      <button
        type="button"
        className="btn lane-inspector-share"
        onClick={onShare}
        disabled={disabled || sharing}
      >
        <Icon icon={Share2} />
        {sharing ? 'Preparando…' : 'Compartilhar stem'}
      </button>
    </section>
  )
}
