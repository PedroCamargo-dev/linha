// Uma lane da timeline compartilhada: faixa de patch fixa à esquerda (chip,
// nome, M/S) e a forma de onda preenchendo o resto. Todas as lanes têm a mesma
// largura útil, então o eixo do tempo fica alinhado entre elas.
// Tokens apenas, raio <= 2px, alvos >= 44px.

import type { CSSProperties } from 'react'
import type { StemState } from '../lib/mix'
import { STEM_COLOR, STEM_LABEL, type Stem } from '../lib/stems'
import Waveform from './Waveform'

export interface TimelineLaneProps {
  stem: Stem
  /** Estado atual do canal (volume 0..1, pan -1..1). */
  state: StemState
  /** Envelopes min/max do stem, já lidos do `peaks.json`. */
  peaks: Array<[number, number]>
  /** Lane aberta no inspetor. */
  selected: boolean
  /** Mudo ou fora do solo de outro canal: forma de onda abafada. */
  dimmed: boolean
  /** Abre esta lane no inspetor. */
  onSelect: () => void
  /** Aplica um patch no canal; o Mixer repassa ao player na hora. */
  onChange: (patch: Partial<StemState>) => void
}

export default function TimelineLane({
  stem,
  state,
  peaks,
  selected,
  dimmed,
  onSelect,
  onChange,
}: TimelineLaneProps) {
  const label = STEM_LABEL[stem]

  return (
    <div
      className={`timeline-lane${selected ? ' timeline-lane-selected' : ''}${
        dimmed ? ' timeline-lane-dim' : ''
      }`}
      data-stem={stem}
      style={{ '--k': STEM_COLOR[stem] } as CSSProperties}
      role="group"
      aria-label={`Canal ${label}`}
    >
      <div className="timeline-patch">
        <div className="timeline-patch-head">
          <i className="timeline-chip" aria-hidden="true" />
          <span className="timeline-lane-name">{label}</span>
        </div>

        <div className="timeline-keys" role="group" aria-label={`Mudo e solo de ${label}`}>
          <button
            type="button"
            className={`timeline-key${state.mute ? ' on' : ''}`}
            onClick={() => {
              onSelect()
              onChange({ mute: !state.mute })
            }}
            aria-pressed={state.mute}
            aria-label={`Mudo de ${label}`}
            title="Mudo (M)"
          >
            M
          </button>
          <button
            type="button"
            className={`timeline-key solo${state.solo ? ' on' : ''}`}
            onClick={() => {
              onSelect()
              onChange({ solo: !state.solo })
            }}
            aria-pressed={state.solo}
            aria-label={`Solo de ${label}`}
            title="Solo (S)"
          >
            S
          </button>
        </div>
      </div>

      <div className="timeline-lane-wave">
        <Waveform peaks={peaks} color={STEM_COLOR[stem]} />
      </div>
    </div>
  )
}
