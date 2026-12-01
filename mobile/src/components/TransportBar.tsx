// Transporte do Mixer: voltar/avançar 10 s, tocar/pausar, relógio `m:ss` e
// slider de posição. O slider mostra a posição durante o arrasto localmente e
// só pede o seek no `pointerup`/tecla solta: um `onChange` de range dispara a
// cada passo e um seek por passo reposicionaria os seis stems dezenas de vezes.
// Tokens apenas, 1px de borda, raio <= 2px, sem glow; alvos >= 44px.

import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { useState } from 'react'
import Icon from './Icon'
import { formatClock } from '../lib/playback'

/** Salto dos botões de navegação, em segundos. */
const SKIP_SEC = 10

export interface TransportBarProps {
  /** Em reprodução (rótulo do botão e `aria-pressed`). */
  playing: boolean
  /** Instante atual, em segundos. */
  currentTime: number
  /** Duração total, em segundos (0 enquanto desconhecida). */
  duration: number
  /** Alterna tocar/pausar. */
  onPlayPause: () => void
  /** Novo instante pedido pelo slider ou pelos saltos, em segundos. */
  onSeek: (seconds: number) => void
}

/** Grampeia o instante em `[0, total]` (ou `[0, ∞)` sem duração). */
function clampTime(value: number, total: number): number {
  const finite = Number.isFinite(value) ? value : 0
  const upper = total > 0 ? total : Number.POSITIVE_INFINITY
  return Math.min(Math.max(finite, 0), upper)
}

export default function TransportBar({
  playing,
  currentTime,
  duration,
  onPlayPause,
  onSeek,
}: TransportBarProps) {
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0
  // Durante o arrasto, o thumb segue o dedo mesmo com o relógio tocando.
  const [draft, setDraft] = useState<number | null>(null)
  const value = draft ?? clampTime(currentTime, total)

  const commit = (seconds: number) => {
    setDraft(null)
    onSeek(clampTime(seconds, total))
  }

  const skip = (delta: number) => {
    setDraft(null)
    onSeek(clampTime(clampTime(currentTime, total) + delta, total))
  }

  return (
    <div className="transport" role="group" aria-label="Transporte">
      <div className="transport-main">
        <div className="transport-buttons">
          <button
            type="button"
            className="transport-skip"
            onClick={() => skip(-SKIP_SEC)}
            aria-label="Voltar 10 segundos"
          >
            <Icon icon={SkipBack} size={16} />
            <span className="transport-skip-label mono">−10</span>
          </button>

          <button
            type="button"
            className="btn transport-toggle"
            onClick={onPlayPause}
            aria-pressed={playing}
          >
            <Icon icon={playing ? Pause : Play} />
            {playing ? 'Pausar' : 'Tocar'}
          </button>

          <button
            type="button"
            className="transport-skip"
            onClick={() => skip(SKIP_SEC)}
            aria-label="Avançar 10 segundos"
          >
            <Icon icon={SkipForward} size={16} />
            <span className="transport-skip-label mono">+10</span>
          </button>
        </div>

        <div className="transport-times mono" aria-label="Tempo">
          <span>{formatClock(value)}</span>
          <span>/ {formatClock(total)}</span>
        </div>
      </div>

      <input
        className="transport-seek"
        type="range"
        min={0}
        max={total > 0 ? total : 1}
        step={0.05}
        value={value}
        aria-label="Posição da reprodução"
        aria-valuetext={`${formatClock(value)} de ${formatClock(total)}`}
        onChange={(event) => setDraft(clampTime(Number(event.currentTarget.value), total))}
        onPointerUp={(event) => {
          if (draft !== null) commit(Number(event.currentTarget.value))
        }}
        onKeyUp={(event) => {
          if (draft !== null) commit(Number(event.currentTarget.value))
        }}
        onBlur={() => {
          if (draft !== null) commit(draft)
        }}
      />
    </div>
  )
}
