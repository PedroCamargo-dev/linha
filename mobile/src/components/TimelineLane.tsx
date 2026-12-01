// Uma lane da timeline do Mixer: a forma de onda do stem ocupando toda a
// largura útil, com o fundo levemente tingido pela cor do canal. Todas as lanes
// têm a mesma largura, então o eixo do tempo fica alinhado entre elas.
// Tokens apenas, raio <= 2px.

import type { CSSProperties } from 'react'
import { STEM_COLOR, STEM_LABEL, type Stem } from '../lib/stems'
import Waveform from './Waveform'

export interface TimelineLaneProps {
  stem: Stem
  /** Envelopes min/max do stem, já lidos do `peaks.json`. */
  peaks: Array<[number, number]>
  /** Mudo ou fora do solo de outro canal: forma de onda abafada. */
  dimmed: boolean
}

export default function TimelineLane({ stem, peaks, dimmed }: TimelineLaneProps) {
  return (
    <div
      className={`timeline-lane${dimmed ? ' timeline-lane-dim' : ''}`}
      data-stem={stem}
      style={{ '--k': STEM_COLOR[stem] } as CSSProperties}
      role="img"
      aria-label={`Forma de onda de ${STEM_LABEL[stem]}`}
    >
      <div className="timeline-lane-wave">
        <Waveform peaks={peaks} color={STEM_COLOR[stem]} />
      </div>
    </div>
  )
}
