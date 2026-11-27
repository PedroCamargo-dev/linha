import type { Track } from '../types'
import { fmtDb, fmtPan } from '../lib/format'
import { trackHex } from '../lib/project'
import { Cable } from './Cable'

type Props = {
  track: Track
  index: number
  selected: boolean
  recording: boolean
  anySolo: boolean
  onUpdate: (patch: Partial<Track>) => void
}

export function PatchCell({ track, index, selected, recording, anySolo, onUpdate }: Props) {
  const hex = trackHex(track.color)
  const dimmed = (anySolo && !track.solo) || track.mute

  return (
    <div
      className={`pcell${selected ? ' selected' : ''}${track.armed ? ' armed' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      style={{ opacity: track.mute ? 0.62 : 1, ['--k' as string]: hex }}
    >
      <div className="pc-head">
        <span className="pc-num">{String(index + 1).padStart(2, '0')}</span>
        <i className="pc-chip" style={{ background: hex }} />
        <input
          className="pc-name"
          value={track.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          onPointerDown={(e) => e.stopPropagation()}
          spellCheck={false}
          aria-label={`Nome do canal ${index + 1}`}
        />
      </div>

      <div className={`pc-src${track.armed ? ' arm' : ''}`}>{track.source}</div>

      <Cable hex={hex} armed={track.armed} live={recording} />

      <div className="pc-ctl">
        <button
          className={`key${track.mute ? ' on' : ''}`}
          onClick={() => onUpdate({ mute: !track.mute })}
          aria-pressed={track.mute}
          title="Mudo (M)"
        >
          M
        </button>
        <button
          className={`key solo${track.solo ? ' on' : ''}`}
          onClick={() => onUpdate({ solo: !track.solo })}
          aria-pressed={track.solo}
          title="Solo (S)"
        >
          S
        </button>
        <button
          className={`key rec${track.armed ? ' on' : ''}`}
          onClick={() => onUpdate({ armed: !track.armed })}
          aria-pressed={track.armed}
          title="Armar para gravação"
        >
          ●
        </button>
        <input
          className="fader"
          type="range"
          min={0}
          max={1.2}
          step={0.01}
          value={track.volume}
          onChange={(e) => onUpdate({ volume: Number(e.target.value) })}
          aria-label={`Volume de ${track.name}`}
          style={{ opacity: dimmed ? 0.6 : 1 }}
        />
        <span className="db">{fmtDb(track.volume)}</span>
      </div>

      <label className="pan">
        <span className="pl">PAN</span>
        <input
          type="range"
          min={-1}
          max={1}
          step={0.01}
          value={track.pan}
          onChange={(e) => onUpdate({ pan: Number(e.target.value) })}
          aria-label={`Panorama de ${track.name}`}
        />
        <span className="pv">{fmtPan(track.pan)}</span>
      </label>
    </div>
  )
}
