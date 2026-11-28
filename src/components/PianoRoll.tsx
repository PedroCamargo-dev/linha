import { useEffect, useMemo, useRef, useState } from 'react'
import type { Clip, Instrument, MidiNote, Project, SnapMode } from '../types'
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
  onInstrument: (patch: Partial<Instrument>) => void
  onQuantize: (ends: boolean) => void
  onClose: () => void
}

type Drag = {
  id: string
  mode: 'move' | 'size'
  start0: number
  pitch0: number
  dur0: number
  clientX: number
  clientY: number
  patch: { start: number; pitch: number; duration: number }
}

export function PianoRoll({
  clip,
  trackName,
  instrument,
  project,
  pps,
  snap,
  onNotes,
  onInstrument,
  onQuantize,
  onClose,
}: Props) {
  const gridRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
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

  const beginDrag = (note: MidiNote, mode: 'move' | 'size') => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const origin = { x: e.clientX, y: e.clientY }
    const start0 = note.start
    const pitch0 = note.pitch
    const dur0 = note.duration
    setDrag({ id: note.id, mode, start0, pitch0, dur0, clientX: origin.x, clientY: origin.y, patch: { start: start0, pitch: pitch0, duration: dur0 } })

    const move = (ev: PointerEvent) => {
      const dt = (ev.clientX - origin.x) / scale
      if (mode === 'size') {
        const raw = Math.max(0.05, dur0 + dt)
        const duration = snap === 'off' ? Math.round(raw * 1000) / 1000 : Math.max(beatStep / 2, Math.round(raw / beatStep) * beatStep)
        setDrag((d) => (d ? { ...d, patch: { ...d.patch, duration } } : d))
        return
      }
      const dp = -Math.round((ev.clientY - origin.y) / ROW)
      const raw = Math.max(0, start0 + dt)
      const start = snap === 'off' ? Math.round(raw * 1000) / 1000 : Math.round(raw / beatStep) * beatStep
      const pitch = Math.max(LOW, Math.min(HIGH, pitch0 + dp))
      setDrag((d) => (d ? { ...d, patch: { start, pitch, duration: dur0 } } : d))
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

      <div className="prbody" ref={bodyRef}>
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
                  onPointerDown={beginDrag(n, 'move')}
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
      <footer className="prfoot">
        <span>
          clique no grid cria · arraste move · alça da direita muda o tamanho · clique direito apaga
        </span>
        <span className="caps">midi</span>
      </footer>
    </section>
  )
}
