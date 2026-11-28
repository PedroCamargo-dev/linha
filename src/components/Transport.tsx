import { useEffect, useRef, useState, type RefObject } from 'react'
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
  detecting: boolean
  onDetectTempo: () => void
  zoom: number
  device: string
  devices: MediaDeviceInfo[]
  deviceId: string
  onDevice: (id: string) => void
  sampleRate: number
  health: { glitches: number; maxLagMs: number; seconds: number; perMinute: number }
  latencyMs: number
  inputOffset: number
  calibrating: boolean
  onCalibrate: () => void
  onOffset: (ms: number) => void
  speed: number
  stretching: boolean
  onSpeed: (v: number) => void
  armed: boolean
  monitoring: boolean
  onMonitor: (v: boolean) => void
  onPlay: () => void
  onStop: () => void
  onRecord: () => void
  onBpm: (v: number) => void
  onSig: (v: number) => void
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
  detecting,
  onDetectTempo,
  zoom,
  device,
  devices,
  deviceId,
  onDevice,
  sampleRate,
  health,
  latencyMs,
  inputOffset,
  calibrating,
  onCalibrate,
  onOffset,
  speed,
  stretching,
  onSpeed,
  armed,
  monitoring,
  onMonitor,
  onPlay,
  onStop,
  onRecord,
  onBpm,
  onSig,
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
          <select
            className="speedsel"
            value={speed}
            onChange={(e) => onSpeed(Number(e.target.value))}
            disabled={stretching}
            aria-label="Velocidade de reprodução"
            title="Tocar mais devagar sem mudar o tom"
          >
            {[1, 0.9, 0.8, 0.75, 0.7, 0.6, 0.5].map((v) => (
              <option key={v} value={v}>
                {Math.round(v * 100)}%
              </option>
            ))}
          </select>
          <span className="caps">vel</span>
        </div>

        <div className="tbpm">
          <BpmField bpm={bpm} onBpm={onBpm} />
          <span>BPM</span>
          <button
            className="syncbtn"
            onClick={onDetectTempo}
            disabled={detecting}
            title="Detectar o andamento da música (aplica só com 80% de confiança)"
            aria-label="Detectar andamento da música"
          >
            {detecting ? '…' : 'sinc'}
          </button>
          <select
            className="sigsel mono"
            value={beatsPerBar}
            onChange={(e) => onSig(Number(e.target.value))}
            aria-label="Fórmula de compasso"
            title="Fórmula de compasso (o marcador de andamento no playhead muda junto)"
          >
            {[2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n}/4
              </option>
            ))}
          </select>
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
          <span className="thead">
            <span className="caps">entrada</span>
            <button
              className={`monbtn${monitoring ? ' on' : ''}`}
              onClick={() => onMonitor(!monitoring)}
              disabled={!armed}
              title={
                monitoring
                  ? 'Monitoração ligada — cuidado com microfonia'
                  : 'Ouvir a entrada enquanto grava'
              }
              aria-pressed={monitoring}
            >
              mon
            </button>
          </span>
          <InputMeter engine={engine} armed={armed} />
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
            {' · '}
            <span className={`health${health.glitches > 0 ? ' bad' : ''}`} title="Falhas de áudio detectadas neste transporte (relógio de áudio atrás do tempo real)">
              {health.glitches > 0 ? `${health.glitches} falhas` : 'sem falhas'}
            </span>
          </span>
          <span className="latrow">
            <span className="pl">lat</span>
            <input
              className="latnum"
              type="number"
              min={0}
              max={500}
              step={0.5}
              value={Number(inputOffset.toFixed(1))}
              onChange={(e) => onOffset(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
              aria-label="Compensação de latência de entrada em milissegundos"
              title="Compensação aplicada a cada take. Digite o valor da sua interface ou meça com cabo de retorno."
            />
            <span className="pl">ms</span>
            <button
              className="latbtn"
              onClick={onCalibrate}
              disabled={calibrating}
              title="Medir: toca três cliques e escuta de volta. Precisa de cabo de retorno ou canal loopback."
            >
              {calibrating ? '…' : 'medir'}
            </button>
          </span>
        </div>
      </div>
    </footer>
  )
}

const fmtBpm = (v: number) => String(Math.round(v * 10) / 10)

/**
 * A controlled number field that lets you actually type. The project value is
 * only committed on Enter/blur; rejecting intermediate values on every
 * keystroke would snap the field back and make 128 impossible to replace.
 */
function BpmField({ bpm, onBpm }: { bpm: number; onBpm: (v: number) => void }) {
  const [draft, setDraft] = useState(fmtBpm(bpm))
  const [focused, setFocused] = useState(false)
  const cancel = useRef(false)

  useEffect(() => {
    if (!focused) setDraft(fmtBpm(bpm))
  }, [bpm, focused])

  const commit = () => {
    const v = Number(draft.replace(',', '.'))
    if (Number.isFinite(v) && v >= 30 && v <= 300) onBpm(Math.round(v * 10) / 10)
    else setDraft(fmtBpm(bpm))
  }

  return (
    <input
      className="bpmfield mono"
      value={draft}
      inputMode="decimal"
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value.replace(/[^\d.,]/g, '').replace(',', '.'))}
      onBlur={() => {
        setFocused(false)
        if (cancel.current) {
          cancel.current = false
          setDraft(fmtBpm(bpm))
          return
        }
        commit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          cancel.current = true
          e.currentTarget.blur()
        }
      }}
      aria-label="Andamento em BPM"
      title="Andamento — digite e pressione Enter"
    />
  )
}

function InputMeter({ engine, armed }: { engine: Engine; armed: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const el = ref.current?.querySelector('i') as HTMLElement | null
      if (el) {
        const v = engine.inputLevel()
        const db = v > 0 ? 20 * Math.log10(v) : -60
        const norm = Math.max(0, Math.min(1, (db + 54) / 54))
        el.style.width = `${(norm * 100).toFixed(1)}%`
        el.classList.toggle('hot', db > -6)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine])

  return (
    <span className={`meter2 inmeter${armed ? '' : ' idle'}`} ref={ref} aria-hidden="true">
      <span>
        <i />
      </span>
    </span>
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
