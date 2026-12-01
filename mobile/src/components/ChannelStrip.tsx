// Channel strip do Mixer: uma linha compacta por stem com nome + M/S, volume e
// pan inline e um medidor fino sob o volume. Substitui o inspetor separado —
// os seis canais ficam sempre visíveis à esquerda da timeline.
// Tokens apenas, raio <= 2px, alvos M/S >= 44px.

import type { CSSProperties } from 'react'
import type { StemState } from '../lib/mix'
import { STEM_COLOR, STEM_LABEL, STEM_UI_ORDER, type Stem } from '../lib/stems'

/** Piso e teto do medidor em dBFS. */
const METER_FLOOR_DB = -48

export interface ChannelStripProps {
  /** Estado dos seis canais. */
  states: Record<Stem, StemState>
  /** RMS pós-fader de cada stem, 0..1. */
  levels: Record<Stem, number>
  /** Aplica um patch no canal; o Mixer repassa ao player na hora. */
  onChange: (stem: Stem, patch: Partial<StemState>) => void
}

/** Ganho em dB com o vocabulário do desktop (`0.0`, `−6.0`, `−∞`). */
function formatGain(volume: number): string {
  if (!Number.isFinite(volume) || volume <= 0.0001) return '−∞'
  const db = Math.round(20 * Math.log10(volume) * 10) / 10
  if (db === 0) return '0.0'
  return `${db > 0 ? '+' : '−'}${Math.abs(db).toFixed(1)}`
}

/** Pan curto: `C`, `L 50`, `R 100`. */
function formatPan(pan: number): string {
  if (!Number.isFinite(pan) || Math.abs(pan) < 0.02) return 'C'
  return `${pan < 0 ? 'L' : 'R'} ${Math.round(Math.abs(pan) * 100)}`
}

/** Converte o RMS do analyser em 0..1 para a barra do medidor. */
function meterFraction(level: number): number {
  if (!Number.isFinite(level) || level <= 0) return 0
  const db = 20 * Math.log10(level)
  return Math.min(1, Math.max(0, (db - METER_FLOOR_DB) / -METER_FLOOR_DB))
}

export default function ChannelStrip({ states, levels, onChange }: ChannelStripProps) {
  return (
    <div className="channel-strip" role="group" aria-label="Canais dos stems">
      <div className="channel-strip-head" aria-hidden="true">
        Canais
      </div>

      {STEM_UI_ORDER.map((stem) => {
        const label = STEM_LABEL[stem]
        const state = states[stem]
        const percent = Math.round(meterFraction(levels[stem]) * 100)

        return (
          <div
            key={stem}
            className={`channel${state.mute ? ' channel-dim' : ''}`}
            style={{ '--k': STEM_COLOR[stem] } as CSSProperties}
            role="group"
            aria-label={`Canal ${label}`}
          >
            <div className="channel-head">
              <div className="channel-name">
                <i className="channel-chip" aria-hidden="true" />
                <span>{label}</span>
              </div>

              <div className="channel-keys" role="group" aria-label={`Mudo e solo de ${label}`}>
                <button
                  type="button"
                  className={`channel-key${state.mute ? ' on' : ''}`}
                  onClick={() => onChange(stem, { mute: !state.mute })}
                  aria-pressed={state.mute}
                  aria-label={`Mudo de ${label}`}
                  title="Mudo (M)"
                >
                  M
                </button>
                <button
                  type="button"
                  className={`channel-key solo${state.solo ? ' on' : ''}`}
                  onClick={() => onChange(stem, { solo: !state.solo })}
                  aria-pressed={state.solo}
                  aria-label={`Solo de ${label}`}
                  title="Solo (S)"
                >
                  S
                </button>
              </div>
            </div>

            <div className="channel-controls">
              <label className="channel-fader">
                <span className="channel-fader-head">
                  <span className="channel-label">Vol</span>
                  <span className="channel-value mono">{formatGain(state.volume)}</span>
                </span>
                <input
                  className="channel-range"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={state.volume}
                  onChange={(event) => onChange(stem, { volume: Number(event.currentTarget.value) })}
                  aria-label={`Volume de ${label}`}
                  aria-valuetext={`${formatGain(state.volume)} decibéis`}
                />
                <span
                  className="channel-meter"
                  role="meter"
                  aria-label={`Nível de ${label}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                >
                  <span className="channel-meter-fill" style={{ width: `${percent}%` }} />
                </span>
              </label>

              <label className="channel-fader">
                <span className="channel-fader-head">
                  <span className="channel-label">Pan</span>
                  <span className="channel-value mono">{formatPan(state.pan)}</span>
                </span>
                <input
                  className="channel-range"
                  type="range"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={state.pan}
                  onChange={(event) => onChange(stem, { pan: Number(event.currentTarget.value) })}
                  aria-label={`Panorama de ${label}`}
                  aria-valuetext={formatPan(state.pan)}
                />
              </label>
            </div>
          </div>
        )
      })}
    </div>
  )
}
