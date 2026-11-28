import { useEffect, useMemo, useRef, useState } from 'react'
import type { CCController, CCLane, Clip, Instrument, MidiNote, Project, SnapMode } from '../types'
import { midiToFreq, pitchName, isBlack } from '../lib/midi'
import { beatTicks, snapStepAt } from '../lib/tempo'

const ROW = 11
const KEYS = 44
const LOW = 21
const HIGH = 108

type Props = {
  clip: Clip
  trackName: string
  instrument: Instrument
  project: Project
  pps: number
  snap: SnapMode
  onNotes: (fn: (notes: MidiNote[]) => MidiNote[]) => void
  onCC: (fn: (lanes: CCLane[]) => CCLane[]) => void
  onInstrument: (patch: Partial<Instrument>) => void
  onQuantize: (ends: boolean) => void
  onClose: () => void
  midi: { on: boolean; supported: boolean; devices: string[]; error?: string }
  recording: boolean
  quantizeLive: boolean
  onConnectMidi: () => void
  onToggleRecord: () => void
  onQuantizeLive: (value: boolean) => void
}

type Drag = {
  id: string
  mode: 'move' | 'size' | 'velocity'
  start0: number
  pitch0: number
  dur0: number
  vel0: number
  clientX: number
  clientY: number
  patch: { start: number; pitch: number; duration: number; velocity: number }
}

export function PianoRoll({
  clip,
  trackName,
  instrument,
  project,
  pps,
  snap,
  onNotes,
  onCC,
  onInstrument,
  onQuantize,
  onClose,
  midi,
  recording,
  quantizeLive,
  onConnectMidi,
  onToggleRecord,
  onQuantizeLive,
}: Props) {
  const gridRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const laneRef = useRef<HTMLDivElement | null>(null)
  const syncing = useRef(false)
  const [laneMode, setLaneMode] = useState<'vel' | CCController>('vel')
  const [drag, setDrag] = useState<Drag | null>(null)

  const notes = clip.notes ?? []
  // fill the width when the clip is short, otherwise keep the project's zoom
  const fit = (Math.max(360, typeof window === 'undefined' ? 1200 : window.innerWidth) - KEYS - 12) / Math.max(0.5, clip.duration)
  const scale = Math.max(pps, Math.min(140, fit))
  const width = Math.max(240, clip.duration * scale)
  const height = (HIGH - LOW + 1) * ROW

  // open around the notes, not around C8
  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const center = notes.length
      ? Math.round(notes.reduce((n, x) => n + x.pitch, 0) / notes.length)
      : 64
    body.scrollTop = Math.max(0, (HIGH - center) * ROW - body.clientHeight / 2)
    // only when the clip changes: scrolling while editing would fight the user
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id])

  const step = useMemo(() => snapStepAt(project, clip.start, snap), [project, clip.start, snap])

  const ticks = useMemo(() => {
    return beatTicks(project, clip.start, clip.start + clip.duration).map((t) => ({
      x: (t.time - clip.start) * scale,
      bar: t.bar,
    }))
  }, [project, clip.start, clip.duration, scale])

  const shown = (n: MidiNote): MidiNote => (drag && drag.id === n.id ? { ...n, ...drag.patch } : n)

  const beatStep = Math.max(0.05, step || 60 / project.bpm)

  const addAt = (clientX: number, clientY: number) => {
    const rect = gridRef.current?.getBoundingClientRect()
    if (!rect) return
    const rawTime = (clientX - rect.left) / scale
    const start = Math.max(0, Math.round(rawTime / beatStep) * beatStep)
    const pitch = Math.max(LOW, Math.min(HIGH, HIGH - Math.floor((clientY - rect.top) / ROW)))
    const duration = Math.min(beatStep, Math.max(0.05, clip.duration - start))
    if (start >= clip.duration - 0.02) return
    onNotes((list) => [
      ...list,
      {
        id: `note-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5)}`,
        pitch,
        start: Math.round(start * 1000) / 1000,
        duration: Math.round(duration * 1000) / 1000,
        velocity: 0.8,
      },
    ])
  }

  const beginDrag = (note: MidiNote, mode: 'move' | 'size' | 'velocity') => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const origin = { x: e.clientX, y: e.clientY }
    const start0 = note.start
    const pitch0 = note.pitch
    const dur0 = note.duration
    const vel0 = note.velocity
    setDrag({
      id: note.id,
      mode,
      start0,
      pitch0,
      dur0,
      vel0,
      clientX: origin.x,
      clientY: origin.y,
      patch: { start: start0, pitch: pitch0, duration: dur0, velocity: vel0 },
    })

    const move = (ev: PointerEvent) => {
      const dt = (ev.clientX - origin.x) / scale
      if (mode === 'velocity') {
        const velocity = Math.max(0.02, Math.min(1, vel0 - (ev.clientY - origin.y) / 80))
        setDrag((d) => (d ? { ...d, patch: { ...d.patch, velocity: Math.round(velocity * 1000) / 1000 } } : d))
        return
      }
      if (mode === 'size') {
        const raw = Math.max(0.05, dur0 + dt)
        const duration = snap === 'off' ? Math.round(raw * 1000) / 1000 : Math.max(beatStep / 2, Math.round(raw / beatStep) * beatStep)
        setDrag((d) => (d ? { ...d, patch: { ...d.patch, duration, velocity: vel0 } } : d))
        return
      }
      const dp = -Math.round((ev.clientY - origin.y) / ROW)
      const raw = Math.max(0, start0 + dt)
      const start = snap === 'off' ? Math.round(raw * 1000) / 1000 : Math.round(raw / beatStep) * beatStep
      const pitch = Math.max(LOW, Math.min(HIGH, pitch0 + dp))
      setDrag((d) => (d ? { ...d, patch: { start, pitch, duration: dur0, velocity: vel0 } } : d))
    }

    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDrag((d) => {
        if (d) {
          onNotes((list) =>
            list.map((n) =>
              n.id === d.id
                ? {
                    ...n,
                    start: Math.round(d.patch.start * 1000) / 1000,
                    pitch: d.patch.pitch,
                    duration: Math.round(d.patch.duration * 1000) / 1000,
                    velocity: d.patch.velocity,
                  }
                : n,
            ),
          )
        }
        return null
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const LANE_H = 78
  const laneY = (value: number) => LANE_H - 6 - (Math.min(127, Math.max(0, value)) / 127) * (LANE_H - 12)
  const laneValue = (y: number) => Math.min(127, Math.max(0, ((LANE_H - 6 - y) / (LANE_H - 12)) * 127))

  const ccLane = laneMode === 'vel' ? null : (clip.cc ?? []).find((l) => l.controller === laneMode) ?? null
  const ccPoints = [...(ccLane?.points ?? [])].sort((a, b) => a.time - b.time)

  const editLane = (controller: CCController, fn: (points: CCLane['points']) => CCLane['points']) => {
    onCC((lanes) => {
      const found = lanes.find((l) => l.controller === controller)
      if (!found) return [...lanes, { controller, points: fn([]) }]
      return lanes.map((l) => (l.controller === controller ? { ...l, points: fn(l.points) } : l))
    })
  }

  const addCcPoint = (clientX: number, clientY: number) => {
    if (laneMode === 'vel') return
    const rect = laneRef.current?.getBoundingClientRect()
    if (!rect) return
    const raw = Math.max(0, Math.min(clip.duration, (clientX - rect.left) / scale))
    const time = Math.round(raw / beatStep) * beatStep
    const value = Math.round(laneValue(clientY - rect.top))
    editLane(laneMode, (points) => [
      ...points,
      { id: `cc-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5)}`, time: Math.round(time * 1000) / 1000, value },
    ])
  }

  const dragCcPoint = (point: { id: string; time: number; value: number }) => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const rect = laneRef.current?.getBoundingClientRect()
    if (!rect) return
    const move = (ev: PointerEvent) => {
      const raw = Math.max(0, Math.min(clip.duration, (ev.clientX - rect.left) / scale))
      const time = snap === 'off' ? raw : Math.round(raw / beatStep) * beatStep
      const value = Math.round(laneValue(ev.clientY - rect.top))
      editLane(laneMode as CCController, (points) =>
        points.map((p) =>
          p.id === point.id ? { ...p, time: Math.round(time * 1000) / 1000, value } : p,
        ),
      )
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <section className="pianoroll" aria-label="Piano roll">
      <header className="prhead">
        <div className="prtitle">
          <span className="caps">piano roll</span>
          <b>{trackName}</b>
          <em>
            {notes.length} nota{notes.length === 1 ? '' : 's'} · {clip.duration.toFixed(2)} s ·{' '}
            {snap === 'off' ? 'livre' : snap === 'bar' ? 'compasso' : 'batida'} (
            {beatStep.toFixed(3)} s)
          </em>
        </div>

        <label className="prfield">
          <span className="caps">onda</span>
          <select
            value={instrument.wave}
            onChange={(e) => onInstrument({ wave: e.target.value as Instrument['wave'] })}
            aria-label="Forma de onda do instrumento"
          >
            <option value="triangle">triângulo</option>
            <option value="sawtooth">serra</option>
            <option value="square">quadrada</option>
            <option value="sine">seno</option>
          </select>
        </label>
        <label className="prfield">
          <span className="caps">corte</span>
          <input
            type="number"
            min={200}
            max={18000}
            step={100}
            value={instrument.cutoff}
            onChange={(e) => onInstrument({ cutoff: Math.max(200, Math.min(18000, Number(e.target.value) || 5200)) })}
            aria-label="Corte do filtro em Hz"
          />
        </label>

        <div className="prmidi">
          <button
            className={`btn ghost${midi.on ? ' on' : ''}`}
            onClick={onConnectMidi}
            title="Entrada MIDI (Web MIDI)"
          >
            MIDI in{midi.on ? ` · ${midi.devices.length}` : ''}
          </button>
          <button
            className={`btn ${recording ? 'primary' : 'ghost'}`}
            onClick={onToggleRecord}
            disabled={!midi.on}
            title="Gravar notas da entrada MIDI no clipe aberto (o canal precisa estar armado)"
          >
            {recording ? '■ parar' : '● gravar'}
          </button>
          <label className="prq">
            <input
              type="checkbox"
              checked={quantizeLive}
              onChange={(e) => onQuantizeLive(e.target.checked)}
            />
            quantizar
          </label>
          {midi.error && <span className="prerr">{midi.error}</span>}
        </div>

        <div className="pracoes">
          <button className="btn ghost" onClick={() => onQuantize(false)} title="Encaixar o início das notas na grade">
            quantizar
          </button>
          <button className="btn ghost" onClick={() => onQuantize(true)} title="Encaixar início e fim das notas">
            quantizar fins
          </button>
          <button className="btn ghost" onClick={onClose} title="Fechar o piano roll (Esc)">
            fechar
          </button>
        </div>
      </header>

      <div
        className="prbody"
        ref={bodyRef}
        onScroll={(e) => {
          if (syncing.current) return
          syncing.current = true
          const cols = document.querySelector('.prlanecols') as HTMLDivElement | null
          if (cols) cols.scrollLeft = (e.target as HTMLDivElement).scrollLeft
          syncing.current = false
        }}
      >
        <div className="prkeys" style={{ width: KEYS, height }}>
          {Array.from({ length: HIGH - LOW + 1 }, (_, i) => {
            const pitch = HIGH - i
            const black = isBlack(pitch)
            const c = pitch % 12 === 0
            return (
              <div
                key={pitch}
                className={`prkey${black ? ' black' : ''}${c ? ' c' : ''}`}
                style={{ top: i * ROW, height: ROW }}
                onPointerDown={() => {
                  onNotes((list) => [
                    ...list,
                    {
                      id: `note-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5)}`,
                      pitch,
                      start: 0,
                      duration: beatStep,
                      velocity: 0.8,
                    },
                  ])
                }}
                title={`${pitchName(pitch)} · ${midiToFreq(pitch).toFixed(1)} Hz`}
              >
                {c ? pitchName(pitch) : ''}
              </div>
            )
          })}
        </div>

        <div className="prscroll">
          <div
            className="prgrid"
            ref={gridRef}
            data-pps={scale}
            style={{ width, height }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              if (e.target !== e.currentTarget) return
              addAt(e.clientX, e.clientY)
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {Array.from({ length: HIGH - LOW + 1 }, (_, i) => {
              const pitch = HIGH - i
              return (
                <div
                  key={pitch}
                  className={`prrow${isBlack(pitch) ? ' black' : ''}`}
                  style={{ top: i * ROW, height: ROW }}
                />
              )
            })}
            {ticks.map((t, i) => (
              <div key={i} className={`prline${t.bar ? ' bar' : ''}`} style={{ left: t.x }} />
            ))}
            {notes.map((n) => {
              const v = shown(n)
              return (
                <div
                  key={n.id}
                  className={`prnote${drag?.id === n.id ? ' on' : ''}`}
                  style={{
                    left: v.start * scale,
                    top: (HIGH - v.pitch) * ROW,
                    width: Math.max(4, v.duration * scale),
                    height: ROW - 1,
                    opacity: 0.4 + v.velocity * 0.6,
                  }}
                  title={`${pitchName(v.pitch)} · ${v.duration.toFixed(2)} s`}
                  onPointerDown={(e) => beginDrag(n, e.altKey ? 'velocity' : 'move')(e)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    onNotes((list) => list.filter((x) => x.id !== n.id))
                  }}
                >
                  <span className="prhandle" onPointerDown={beginDrag(n, 'size')} />
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <div className="prlanes">
        <div className="prlanekeys" style={{ width: KEYS }}>
          {(['vel', 1, 7, 11] as const).map((m) => (
            <button
              key={String(m)}
              className={`prtab${laneMode === m ? ' on' : ''}`}
              onClick={() => setLaneMode(m)}
              title={
                m === 'vel'
                  ? 'Velocity de cada nota (arraste a barra; Alt+arrastar a nota também)'
                  : `CC${m}${m === 1 ? ' · modulação do filtro' : m === 7 ? ' · volume' : ' · expressão'}`
              }
            >
              {m === 'vel' ? 'VEL' : `CC${m}`}
            </button>
          ))}
          <span className="prlaneval">
            {laneMode === 'vel'
              ? `${notes.length} notas`
              : ccPoints.length
                ? `${Math.round(ccPoints[ccPoints.length - 1].value)}`
                : 'sem pontos'}
          </span>
        </div>
        <div
          className="prlanecols"
          onScroll={(e) => {
            if (syncing.current) return
            syncing.current = true
            if (bodyRef.current) bodyRef.current.scrollLeft = (e.target as HTMLDivElement).scrollLeft
            syncing.current = false
          }}
        >
          <div
            className="prlane"
            ref={laneRef}
            data-pps={scale}
            style={{ width, height: LANE_H }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              if (e.target !== e.currentTarget) return
              addCcPoint(e.clientX, e.clientY)
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {laneMode === 'vel'
              ? notes.map((n) => (
                  <div
                    key={n.id}
                    className="prvel"
                    data-note={n.id}
                    style={{
                      left: n.start * scale,
                      height: Math.max(2, (Math.max(0.02, n.velocity) / 1) * (LANE_H - 12)),
                      bottom: 6,
                    }}
                    title={`velocity ${(n.velocity * 127).toFixed(0)} · arraste`}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      e.preventDefault()
                      const startY = e.clientY
                      const v0 = n.velocity
                      const move = (ev: PointerEvent) => {
                        const velocity = Math.max(0.02, Math.min(1, v0 - (ev.clientY - startY) / (LANE_H - 12)))
                        onNotes((list) =>
                          list.map((x) =>
                            x.id === n.id ? { ...x, velocity: Math.round(velocity * 1000) / 1000 } : x,
                          ),
                        )
                      }
                      const up = () => {
                        window.removeEventListener('pointermove', move)
                        window.removeEventListener('pointerup', up)
                      }
                      window.addEventListener('pointermove', move)
                      window.addEventListener('pointerup', up)
                    }}
                  />
                ))
              : null}

            {laneMode !== 'vel' && ccPoints.length > 1 && (
              <svg className="prccline" width={width} height={LANE_H} aria-hidden>
                <polyline
                  points={ccPoints.map((p) => `${p.time * scale},${laneY(p.value)}`).join(' ')}
                  fill="none"
                  stroke="var(--c4)"
                  strokeWidth={1.5}
                />
              </svg>
            )}
            {laneMode !== 'vel' &&
              ccPoints.map((p) => (
                <div
                  key={p.id}
                  className="prccpt"
                  style={{ left: p.time * scale, top: laneY(p.value) }}
                  title={`CC${laneMode} · ${Math.round(p.value)} em ${p.time.toFixed(2)} s`}
                  onPointerDown={dragCcPoint(p)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    editLane(laneMode, (points) => points.filter((x) => x.id !== p.id))
                  }}
                />
              ))}
          </div>
        </div>
      </div>

      <footer className="prfoot">
        <span>
          clique no grid cria · arraste move · alça da direita muda o tamanho · clique direito apaga
        </span>
        <span className="caps">midi</span>
      </footer>
    </section>
  )
}
