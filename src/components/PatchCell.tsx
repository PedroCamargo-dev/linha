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
  devices: MediaDeviceInfo[]
  onUpdate: (patch: Partial<Track>) => void
  onDelete: () => void
  onSends: () => void
  onComp: () => void
  onAutomation: () => void
  autoOpen: boolean
}

export function PatchCell({
  track,
  index,
  selected,
  recording,
  anySolo,
  devices,
  onUpdate,
  onDelete,
  onSends,
  onComp,
  onAutomation,
  autoOpen,
}: Props) {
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
        <button
          className="pcdel"
          onClick={onDelete}
          title={`Remover ${track.name} (Ctrl+Z desfaz)`}
          aria-label={`Remover o canal ${track.name}`}
        >
          ×
        </button>
      </div>

      {track.armed && devices.length > 0 ? (
        <select
          className={`pc-input${track.armed ? ' arm' : ''}`}
          value={track.inputId ?? ''}
          onChange={(e) => onUpdate({ inputId: e.target.value || undefined })}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={`Entrada de áudio de ${track.name}`}
          title="Qual entrada este canal grava"
        >
          <option value="">entrada padrão</option>
          {devices.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || `entrada ${i + 1}`}
            </option>
          ))}
        </select>
      ) : (
        <div className={`pc-src${track.armed ? ' arm' : ''}`}>{track.source}</div>
      )}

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
        <button
          className={`sendbtn${autoOpen ? ' used' : ''}`}
          onClick={onAutomation}
          title={`Automação de ${track.name}`}
          aria-label={`Automação de ${track.name}`}
          aria-pressed={autoOpen}
        >
          A
        </button>
        <button
          className={`sendbtn${track.sends?.length ? ' used' : ''}`}
          onClick={onSends}
          title={`Envios de ${track.name} (${track.sends?.length ?? 0})`}
          aria-label={`Envios de ${track.name}`}
        >
          →{track.sends?.length ? track.sends.length : ''}
        </button>
        <button
          className={`sendbtn${track.compressor?.enabled ? ' used' : ''}`}
          onClick={onComp}
          title={`Compressor e sidechain de ${track.name}`}
          aria-label={`Compressor de ${track.name}`}
        >
          C
        </button>
      </label>
    </div>
  )
}
