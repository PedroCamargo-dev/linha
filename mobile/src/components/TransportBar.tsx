// Transporte do Mixer: tocar/pausar, relógio `m:ss` e slider de posição.
// Tokens apenas, 1px de borda, raio <= 2px, sem glow; alvos >= 44px.

import { formatClock } from '../lib/playback'

export interface TransportBarProps {
  /** Em reprodução (rótulo do botão e `aria-pressed`). */
  playing: boolean
  /** Instante atual, em segundos. */
  currentTime: number
  /** Duração total, em segundos (0 enquanto desconhecida). */
  duration: number
  /** Alterna tocar/pausar. */
  onPlayPause: () => void
  /** Novo instante pedido pelo slider, em segundos. */
  onSeek: (seconds: number) => void
}

export default function TransportBar({
  playing,
  currentTime,
  duration,
  onPlayPause,
  onSeek,
}: TransportBarProps) {
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0
  const value = Math.min(
    Math.max(Number.isFinite(currentTime) ? currentTime : 0, 0),
    total > 0 ? total : 0,
  )

  return (
    <div className="transport" role="group" aria-label="Transporte">
      <button
        type="button"
        className="btn transport-toggle"
        onClick={onPlayPause}
        aria-pressed={playing}
      >
        {playing ? 'Pausar' : 'Tocar'}
      </button>

      <div className="transport-times mono">
        <span>{formatClock(value)}</span>
        <span>{formatClock(total)}</span>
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
        onChange={(event) => onSeek(Number(event.currentTarget.value))}
      />
    </div>
  )
}
