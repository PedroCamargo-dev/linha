import { useEffect, useRef, type RefObject } from 'react'
import type { Engine } from '../audio/engine'

type Props = {
  posRef: RefObject<HTMLSpanElement>
  barRef: RefObject<HTMLSpanElement>
  engine: Engine
  playing: boolean
  recording: boolean
  canRecord: boolean
  bpm: number
  beatsPerBar: number
  loopOn: boolean
  metroOn: boolean
  zoom: number
  device: string
  devices: MediaDeviceInfo[]
  deviceId: string
  onDevice: (id: string) => void
  sampleRate: number
  latencyMs: number
  inputOffset: number
  calibrating: boolean
  onCalibrate: () => void
  onPlay: () => void
  onStop: () => void
  onRecord: () => void
  onBpm: (v: number) => void
  onLoop: () => void
  onMetro: () => void
  onZoom: (v: number) => void
}

export function Transport({
  posRef,
  barRef,
  engine,
  playing,
  recording,
  canRecord,
  bpm,
  beatsPerBar,
  loopOn,
  metroOn,
  zoom,
  device,
  devices,
  deviceId,
  onDevice,
  sampleRate,
  latencyMs,
  inputOffset,
  calibrating,
  onCalibrate,
  onPlay,
  onStop,
  onRecord,
  onBpm,
  onLoop,
  onMetro,
  onZoom,
}: Props) {
  return (
    <footer className="transport">
      <div className="tpos">
        <span className="caps">posição</span>
        <div className="trow">
          <span className="big mono" ref={posRef}>
            00:00.00
          </span>
          <span className="bb mono" ref={barRef}>
            1.1.1
          </span>
        </div>
      </div>

      <div className="tcenter">
        <button className="tkey" onClick={onStop} title="Parar (Home)" aria-label="Parar">
          <IconStop />
        </button>
        <button
          className={`tkey play${playing ? ' on' : ''}`}
          onClick={onPlay}
          title="Tocar / pausar (Espaço)"
          aria-label={playing ? 'Pausar' : 'Tocar'}
          style={playing ? { background: 'var(--chalk)' } : undefined}
        >
          <IconPlay />
        </button>
        <button
          className={`tkey rec${recording ? ' on' : ''}`}
          onClick={onRecord}
          disabled={!canRecord}
          title={canRecord ? 'Gravar no canal armado (R)' : 'Arme um canal primeiro'}
          aria-label="Gravar"
          aria-pressed={recording}
        >
          <IconRec />
        </button>
        <button
          className={`tkey${loopOn ? ' on' : ''}`}
          onClick={onLoop}
          title="Repetir trecho (L)"
          aria-label="Repetir"
          aria-pressed={loopOn}
        >
          <IconLoop />
        </button>
        <button
          className={`tkey${metroOn ? ' on' : ''}`}
          onClick={onMetro}
          title="Metrônomo (K)"
          aria-label="Metrônomo"
          aria-pressed={metroOn}
        >
          <IconMetro />
        </button>

        <div className="tbpm">
          <input
            className="bpmfield mono"
            value={bpm}
            onChange={(e) => {
              const v = Number(e.target.value.replace(/\D/g, ''))
              if (v >= 30 && v <= 300) onBpm(v)
            }}
            aria-label="Andamento em BPM"
          />
          <span>BPM</span>
          <span className="sig">
            {beatsPerBar}/4
          </span>
        </div>
      </div>

      <div className="tright">
        <div className="tgroup">
          <span className="thead">
            <span className="caps">saída</span>
            <span className="dbref">−6</span>
          </span>
          <Meter engine={engine} />
        </div>

        <div className="tgroup">
          <span className="caps">zoom</span>
          <div className="zoom">
            <button onClick={() => onZoom(Math.max(8, zoom / 1.4))} aria-label="Diminuir zoom">
              −
            </button>
            <button onClick={() => onZoom(Math.min(180, zoom * 1.4))} aria-label="Aumentar zoom">
              +
            </button>
          </div>
        </div>

        <div className="tgroup">
          <span className="caps">entrada</span>
          {devices.length > 0 ? (
            <select
              className="devicesel"
              value={deviceId}
              onChange={(e) => onDevice(e.target.value)}
              aria-label="Interface de áudio de entrada"
              title="Interface de áudio de entrada"
            >
              <option value="">entrada padrão</option>
              {devices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `entrada ${i + 1}`}
                </option>
              ))}
            </select>
          ) : (
            <span className="l2">{device}</span>
          )}
          <span className="l1">
            {sampleRate ? `${(sampleRate / 1000).toFixed(1)} kHz` : '—'} · {latencyMs.toFixed(1)} ms
          </span>
          <button
            className="latbtn"
            onClick={onCalibrate}
            disabled={calibrating}
            title="Medir a latência de entrada: toca três cliques e escuta de volta pela entrada"
          >
            {calibrating ? 'medindo…' : inputOffset > 0 ? `lat ${inputOffset.toFixed(1)} ms` : 'medir latência'}
          </button>
        </div>
      </div>
    </footer>
  )
}

function Meter({ engine }: { engine: Engine }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const [l, r] = engine.masterLevels()
      const bars = ref.current?.children
      const vals = [l, r]
      for (let i = 0; i < 2; i++) {
        const b = (bars?.[i]?.firstElementChild as HTMLElement) ?? null
        if (!b) continue
        const db = vals[i] > 0 ? 20 * Math.log10(vals[i]) : -60
        const norm = Math.max(0, Math.min(1, (db + 54) / 54))
        b.style.width = `${(norm * 100).toFixed(1)}%`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine])

  return (
    <div className="meter2" ref={ref} aria-hidden="true">
      <span>
        <i />
      </span>
      <span>
        <i />
      </span>
    </div>
  )
}

function IconPlay() {
  return (
    <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
      <path d="M1 1.2 10 6 1 10.8Z" fill="currentColor" />
    </svg>
  )
}
function IconStop() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="currentColor" />
    </svg>
  )
}
function IconRec() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
      <circle cx="5.5" cy="5.5" r="4.5" fill="currentColor" />
    </svg>
  )
}
function IconLoop() {
  return (
    <svg width="15" height="12" viewBox="0 0 15 12" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
      <path d="M2.5 4.5V3.2A1.2 1.2 0 0 1 3.7 2h7.6" />
      <path d="M9.6 0.6 11.6 2 9.6 3.4" />
      <path d="M12.5 7.5v1.3A1.2 1.2 0 0 1 11.3 10H3.7" />
      <path d="M5.4 8.6 3.4 10l2 1.4" />
    </svg>
  )
}
function IconMetro() {
  return (
    <svg width="12" height="13" viewBox="0 0 12 13" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden="true">
      <path d="M4.4 1h3.2l2.6 11H1.8Z" />
      <path d="M6 10.2 8.3 4" />
    </svg>
  )
}
