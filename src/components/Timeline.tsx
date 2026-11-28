import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { AutomationPoint, Clip, Group, Project, SnapMode, TempoPoint, Track } from '../types'
import { beatTicks, snapStepAt, tempoSegments } from '../lib/tempo'
import { clamp, fmtShort } from '../lib/format'
import { getPeaks } from '../audio/peaks'

/** the buffer's own length, so a right-edge trim cannot run past the audio */
let bufferDurationLookup: (id: string) => number | undefined = () => undefined
export function setBufferDurationLookup(fn: (id: string) => number | undefined) {
  bufferDurationLookup = fn
}
function getBufferDuration(id: string) {
  return bufferDurationLookup(id)
}
import { trackHex } from '../lib/project'
import { PatchCell } from './PatchCell'
import { Waveform } from './Waveform'

type Props = {
  project: Project
  pps: number
  selectedClip: string | null
  recordingTrack: string | null
  anySolo: boolean
  scrollerRef: RefObject<HTMLDivElement>
  playheadRef: RefObject<HTMLDivElement>
  headRef: RefObject<HTMLDivElement>
  onSeek: (t: number) => void
  onUpdateTrack: (id: string, patch: Partial<Track>) => void
  onDeleteTrack: (id: string) => void
  onTrackSends: (id: string) => void
  onTrackComp: (id: string) => void
  autoTrack: string | null
  autoParam: 'volume' | 'pan'
  onAutoClose: () => void
  onAutoParam: (p: 'volume' | 'pan') => void
  onAutoAdd: (trackId: string, time: number, value: number) => void
  onAutoMove: (trackId: string, pointId: string, time: number, value: number) => void
  onAutoRemove: (trackId: string, pointId: string) => void
  onAutomationToggle: (trackId: string) => void
  onPunch: (patch: Partial<Project['punch']>) => void
  onPunchToggle: () => void
  onComp: () => void
  onFadeClip: (trackId: string, clipId: string, patch: { fadeIn?: number; fadeOut?: number }) => void
  onOpenMidi: (trackId: string, clipId: string) => void
  onAddMidi: () => void
  onPitch: (semitones: number) => void
  onStretch: (factor: number) => void
  onTransformReset: () => void
  onTempo: (patch: Partial<TempoPoint> & { id?: string }, mode: 'add' | 'update' | 'remove') => void
  onMoveClip: (trackId: string, clipId: string, start: number) => void
  onSelectClip: (id: string | null, additive?: boolean) => void
  onRetrackClip: (clipId: string, toTrackId: string) => void
  selectedIds: string[]
  onLoop: (patch: Partial<Project['loop']>) => void
  onAddTrack: () => void
  onAddGroup: () => void
  snap: SnapMode
  onSnap: (s: SnapMode) => void
  onMarkerAdd: (time: number) => void
  onMarkerRename: (id: string, name: string) => void
  onMarkerDelete: (id: string) => void
  onGroupToggle: (id: string) => void
  onGroupMute: (id: string, v: boolean) => void
  onGroupSolo: (id: string, v: boolean) => void
  onGroupAssign: (groupId: string, trackId: string) => void
  devices: MediaDeviceInfo[]
  onTrimClip: (trackId: string, clipId: string, patch: Partial<Clip>) => void
  onSplit: () => void
  onDuplicate: () => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
  empty?: React.ReactNode
}

const PATCH = 208

export function Timeline(props: Props) {
  const {
    project,
    pps,
    selectedClip,
    recordingTrack,
    anySolo,
    scrollerRef,
    playheadRef,
    headRef,
    onSeek,
    onUpdateTrack,
    onDeleteTrack,
    onTrackSends,
    onTrackComp,
    autoTrack,
    autoParam,
    onAutoClose,
    onAutoParam,
    onAutoAdd,
    onAutoMove,
    onAutoRemove,
    onAutomationToggle,
    onPunch,
    onPunchToggle,
    onComp,
    onFadeClip,
    onOpenMidi,
    onAddMidi,
    onPitch,
    onStretch,
    onTransformReset,
    onTempo,
    onMoveClip,
    onSelectClip,
    onRetrackClip,
    selectedIds,
    onLoop,
    onAddTrack,
    onAddGroup,
    snap,
    onSnap,
    onMarkerAdd,
    onMarkerRename,
    onMarkerDelete,
    onGroupToggle,
    onGroupMute,
    onGroupSolo,
    onGroupAssign,
    devices,
    onTrimClip,
    onSplit,
    onDuplicate,
    onUndo,
    onRedo,
    canUndo,
    canRedo,
    empty,
  } = props

  const segments = useMemo(() => tempoSegments(project), [project.bpm, project.beatsPerBar, project.tempoMap])
  const baseBeat = 60 / project.bpm
  const bar = baseBeat * project.beatsPerBar
  const [viewport, setViewport] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth))
  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const content = Math.max(project.duration + bar * 2, bar * 10, 24)
  const width = Math.max(Math.round(content * pps), viewport - PATCH - 4)

  const span = width / pps
  const labels = useMemo(() => {
    const bars = beatTicks(project, 0, span).filter((t) => t.bar)
    const out: Array<{ t: number; bar: number }> = []
    let lastX = -999
    for (const b of bars) {
      const x = b.time * pps
      if (x - lastX < 74) continue
      lastX = x
      out.push({ t: b.time, bar: b.barIndex + 1 })
    }
    return out
  }, [pps, project, span])

  const rows: Array<
    { type: 'group'; group: Group } | { type: 'track'; track: Track; index: number }
  > = []
  {
    const seen = new Set<string>()
    project.tracks.forEach((track, index) => {
      const group = track.group ? project.groups.find((g) => g.id === track.group) : undefined
      if (group) {
        if (!seen.has(group.id)) {
          seen.add(group.id)
          rows.push({ type: 'group', group })
        }
        if (group.collapsed) return
      }
      rows.push({ type: 'track', track, index })
    })
  }

  const rulerRef = useRef<HTMLDivElement | null>(null)

  const seekFromEvent = useCallback(
    (clientX: number, target: HTMLElement) => {
      const rect = target.getBoundingClientRect()
      const x = clientX - rect.left
      onSeek(clamp(x / pps, 0, span))
    },
    [onSeek, pps, span],
  )

  const onRulerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const startX = e.clientX
    if (e.shiftKey) {
      const rect = el.getBoundingClientRect()
      const t0 = clamp((startX - rect.left) / pps, 0, span)
      let t1 = t0
      const move = (ev: PointerEvent) => {
        t1 = clamp((ev.clientX - rect.left) / pps, 0, span)
        onLoop({ start: Math.min(t0, t1), end: Math.max(t0, t1), enabled: true })
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      onLoop({ start: t0, end: t0 + 0.001, enabled: true })
      return
    }
    seekFromEvent(startX, el)
    const move = (ev: PointerEvent) => seekFromEvent(ev.clientX, el)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const dragLoop = (edge: 'l' | 'r') => (e: React.PointerEvent) => {
    e.stopPropagation()
    const move = (ev: PointerEvent) => {
      const rect = rulerRef.current?.getBoundingClientRect()
      if (!rect) return
      const t = clamp((ev.clientX - rect.left) / pps, 0, span)
      const step = snapStepAt(project, t, 'beat')
      if (edge === 'l') onLoop({ start: Math.min(t, project.loop.end - step / 2) })
      else onLoop({ end: Math.max(t, project.loop.start + step / 2) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const gridStyle: React.CSSProperties = {}

  return (
    <div
      className="scroller"
      ref={scrollerRef}
      onPointerDown={(e) => {
        // a click on the ruler or a channel must not throw away the clip you
        // selected before placing the playhead
        const el = e.target as HTMLElement
        if (el.closest('.clip') || el.closest('.ruler') || el.closest('.pcell')) return
        onSelectClip(null)
      }}
    >
      <div className="inner" style={{ width: PATCH + width }}>
        <div className="rulerrow">
          <div className="corner">
            <span className="caps">canais · {project.tracks.length}</span>
            <span className="mono cornerbpm">{project.bpm} bpm</span>
          </div>
          <div className="ruler" ref={rulerRef} style={{ width }} onPointerDown={onRulerDown}>
            {labels.map((l) => (
              <div key={l.t} className="tick bar" style={{ left: l.t * pps }}>
                <span>{l.bar}</span>
              </div>
            ))}
            {project.tempoMap.map((tp) => (
              <button
                key={tp.id}
                className="tempomark"
                style={{ left: tp.time * pps }}
                title={`${tp.bpm} BPM · ${tp.beatsPerBar}/4 — arraste para mover, clique direito remove`}
                onClick={(e) => {
                  e.stopPropagation()
                  onSeek(tp.time)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onTempo({ id: tp.id }, 'remove')
                }}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  const rect = rulerRef.current?.getBoundingClientRect()
                  if (!rect) return
                  const move = (ev: PointerEvent) =>
                    onTempo({ id: tp.id, time: Math.max(0, (ev.clientX - rect.left) / pps) }, 'update')
                  const up = () => {
                    window.removeEventListener('pointermove', move)
                    window.removeEventListener('pointerup', up)
                  }
                  window.addEventListener('pointermove', move)
                  window.addEventListener('pointerup', up)
                }}
              >
                {tp.bpm}
              </button>
            ))}

            {project.tracks.length > 0 && project.punch.out > project.punch.in && (
              <div
                className={`punchband${project.punch.enabled ? ' on' : ''}`}
                style={{
                  left: project.punch.in * pps,
                  width: Math.max(2, (project.punch.out - project.punch.in) * pps),
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span
                  className="punchhandle l"
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    const rect = (e.currentTarget as HTMLElement).closest('.ruler')?.getBoundingClientRect()
                    if (!rect) return
                    const move = (ev: PointerEvent) =>
                      onPunch({ in: Math.max(0, Math.min((ev.clientX - rect.left) / pps, project.punch.out - 0.1)) })
                    const up = () => {
                      window.removeEventListener('pointermove', move)
                      window.removeEventListener('pointerup', up)
                    }
                    window.addEventListener('pointermove', move)
                    window.addEventListener('pointerup', up)
                  }}
                />
                <span
                  className="punchhandle r"
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    const rect = (e.currentTarget as HTMLElement).closest('.ruler')?.getBoundingClientRect()
                    if (!rect) return
                    const move = (ev: PointerEvent) =>
                      onPunch({ out: Math.max((ev.clientX - rect.left) / pps, project.punch.in + 0.1) })
                    const up = () => {
                      window.removeEventListener('pointermove', move)
                      window.removeEventListener('pointerup', up)
                    }
                    window.addEventListener('pointermove', move)
                    window.addEventListener('pointerup', up)
                  }}
                />
                <b>
                  PUNCH {project.punch.in.toFixed(1)}–{project.punch.out.toFixed(1)}
                </b>
              </div>
            )}

            {project.loop.enabled && project.loop.end > project.loop.start && (
              <div
                className="loopband"
                style={{ left: project.loop.start * pps, width: (project.loop.end - project.loop.start) * pps }}
              >
                <span className="handle l" onPointerDown={dragLoop('l')} />
                <span className="handle r" onPointerDown={dragLoop('r')} />
              </div>
            )}
            {project.markers.map((m) => (
              <button
                key={m.id}
                className="marker"
                style={{ left: m.time * pps }}
                title={`${m.name} · clique vai até ele · duplo clique renomeia · clique direito remove`}
                onClick={(e) => {
                  e.stopPropagation()
                  onSeek(m.time)
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  const name = window.prompt?.('Nome do marcador', m.name)
                  if (name) onMarkerRename(m.id, name)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onMarkerDelete(m.id)
                }}
              >
                <i />
                <span>{m.name}</span>
              </button>
            ))}
            {project.tracks.length > 0 && <div className="headmark" ref={headRef} />}
          </div>
        </div>

        {autoTrack && (
          <div className="autobar" style={{ width }}>
            <span className="caps">automação</span>
            <b>{project.tracks.find((t) => t.id === autoTrack)?.name ?? ''}</b>
            <button className={`pretog${autoParam === 'volume' ? ' on' : ''}`} onClick={() => onAutoParam('volume')}>
              volume
            </button>
            <button className={`pretog${autoParam === 'pan' ? ' on' : ''}`} onClick={() => onAutoParam('pan')}>
              pan
            </button>
            <span className="autohint">clique adiciona ponto · arraste move · clique direito remove</span>
            <button className="btn ghost" onClick={onAutoClose}>
              fechar
            </button>
          </div>
        )}

        {project.tracks.length === 0 && (
          <div className="emptygrid" style={{ width, ...gridStyle }} aria-hidden="true" />
        )}
        {project.tracks.length === 0 && empty}

        {rows.map((row) =>
          row.type === 'group' ? (
            <div className="grouprow" key={row.group.id}>
              <div className="pcell-group">
                <button
                  className="gcaret"
                  onClick={() => onGroupToggle(row.group.id)}
                  aria-label={row.group.collapsed ? 'Abrir grupo' : 'Fechar grupo'}
                >
                  {row.group.collapsed ? '▸' : '▾'}
                </button>
                <span className="gname">{row.group.name}</span>
                <button
                  className={`key${row.group.mute ? ' on' : ''}`}
                  onClick={() => onGroupMute(row.group.id, !row.group.mute)}
                  title="Mudo no grupo"
                >
                  M
                </button>
                <button
                  className={`key solo${row.group.solo ? ' on' : ''}`}
                  onClick={() => onGroupSolo(row.group.id, !row.group.solo)}
                  title="Solo no grupo"
                >
                  S
                </button>
                <select
                  className="gadd"
                  value=""
                  onChange={(e) => e.target.value && onGroupAssign(row.group.id, e.target.value)}
                  title="Trazer um canal para este grupo"
                  aria-label="Adicionar canal ao grupo"
                >
                  <option value="">+</option>
                  {project.tracks
                    .filter((t) => t.group !== row.group.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="lane group" style={{ width, ...gridStyle }} />
            </div>
          ) : (
            <div className="row" key={row.track.id}>
              <PatchCell
                track={row.track}
                index={row.index}
                selected={selectedClip !== null && row.track.clips.some((c) => c.id === selectedClip)}
                recording={recordingTrack === row.track.id}
                anySolo={anySolo}
                devices={devices}
                onUpdate={(patch) => onUpdateTrack(row.track.id, patch)}
                onDelete={() => onDeleteTrack(row.track.id)}
                onSends={() => onTrackSends(row.track.id)}
                onComp={() => onTrackComp(row.track.id)}
                onAutomation={() => onAutomationToggle(row.track.id)}
                autoOpen={autoTrack === row.track.id}
              />
              <div className="lane" data-track-id={row.track.id} style={{ width }}>
                {segments.map((seg, i) => {
                  const from = Math.max(0, seg.from)
                  const to = Math.min(span, seg.to === Infinity ? span : seg.to)
                  if (to <= from) return null
                  const beatPx = (60 / seg.bpm) * pps
                  const barPx = beatPx * seg.beatsPerBar
                  return (
                    <div
                      key={`${seg.from}-${i}`}
                      className="gridseg"
                      style={{
                        left: from * pps,
                        width: (to - from) * pps,
                        backgroundImage: `repeating-linear-gradient(90deg, rgba(232,229,217,0.17) 0 1px, transparent 1px ${barPx}px), repeating-linear-gradient(90deg, rgba(232,229,217,0.055) 0 1px, transparent 1px ${beatPx}px)`,
                        backgroundSize: `${barPx}px 100%, ${beatPx}px 100%`,
                      }}
                    />
                  )
                })}
                {autoTrack === row.track.id && (
                  <AutomationLayer
                    track={row.track}
                    param={autoParam}
                    pps={pps}
                    width={width}
                    height={112}
                    onAdd={(t, v) => onAutoAdd(row.track.id, t, v)}
                    onMove={(id, t, v) => onAutoMove(row.track.id, id, t, v)}
                    onRemove={(id) => onAutoRemove(row.track.id, id)}
                  />
                )}
                {row.track.clips.map((clip) => (
                  <ClipView
                    key={clip.id}
                    clip={clip}
                    track={row.track}
                    pps={pps}
                    snapStep={(t) => snapStepAt(project, t, snap)}
                    selected={selectedIds.includes(clip.id)}
                    onMove={onMoveClip}
                    onTrim={onTrimClip}
                    onSelect={onSelectClip}
                    onRetrack={onRetrackClip}
                    onOpenMidi={onOpenMidi}
                    onFade={onFadeClip}
                  />
                ))}
              </div>
            </div>
          ),
        )}

        {project.tracks.length > 0 && (
          <div className="addrow">
            <div className="pcell-add">
              <button onClick={onAddTrack}>+ canal</button>
              <button onClick={onAddGroup} title="Criar grupo e mover o canal selecionado para ele">
                + grupo
              </button>
            </div>
            <div className="dash" />
            <div className="edithint">
              <label className="snapwrap">
                <span>snap</span>
                <select
                  className="snapsel"
                  value={snap}
                  onChange={(e) => onSnap(e.target.value as SnapMode)}
                  aria-label="Encaixe dos clipes"
                >
                  <option value="beat">batida</option>
                  <option value="bar">compasso</option>
                  <option value="off">livre</option>
                </select>
              </label>
              <div className="egroup">
                <button onClick={() => onMarkerAdd(0)} title="Marcador no playhead (M)">
                  marcador <b>M</b>
                </button>
                <button onClick={onComp} title="Promover o take selecionado na janela (C)">
                  comp <b>C</b>
                </button>
                <button
                  onClick={() => onTempo({ bpm: project.bpm }, 'add')}
                  title="Mudança de andamento no playhead (Y)"
                >
                  andamento <b>Y</b>
                </button>
                <button onClick={onAddMidi} title="Novo clipe MIDI no canal selecionado (N)">
                  midi <b>N</b>
                </button>
                <button
                  onClick={onPunchToggle}
                  title="Ligar/desligar o punch (P) · [ marca in, ] marca out"
                  style={{ color: project.punch.enabled ? 'var(--c1)' : undefined }}
                >
                  punch <b>P</b>
                </button>
              </div>
              <div className="egroup">
                <button onClick={() => onPitch(-1)} title="Abaixar 1 semitom (clipe selecionado)">
                  tom −1
                </button>
                <button onClick={() => onPitch(1)} title="Subir 1 semitom (clipe selecionado)">
                  tom +1
                </button>
                <button onClick={() => onStretch(1 / 1.5)} title="Encurtar o clipe em 1,5× mantendo o tom">
                  esticar ÷1,5
                </button>
                <button onClick={() => onStretch(1.5)} title="Alongar o clipe em 1,5× mantendo o tom">
                  esticar ×1,5
                </button>
                <button onClick={onTransformReset} title="Voltar o clipe ao áudio original">
                  original
                </button>
              </div>
              <div className="egroup">
                <button onClick={onUndo} disabled={!canUndo} title="Desfazer (Ctrl+Z)">
                  desfazer <b>⌃Z</b>
                </button>
                <button onClick={onRedo} disabled={!canRedo} title="Refazer (Ctrl+Shift+Z)">
                  refazer <b>⌃⇧Z</b>
                </button>
                <button onClick={onSplit} title="Dividir o clipe selecionado no playhead (S)">
                  dividir <b>S</b>
                </button>
                <button onClick={onDuplicate} title="Duplicar o canal selecionado (D)">
                  duplicar <b>D</b>
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="fillrow">
          <div className="pcell-fill" />
          <div className="lane fill" style={{ width, ...gridStyle }} />
        </div>

        {project.loop.enabled && project.loop.end > project.loop.start && (
          <div
            className="loopoverlay"
            aria-hidden="true"
            style={{ left: PATCH + project.loop.start * pps, width: (project.loop.end - project.loop.start) * pps }}
          />
        )}

        {project.tracks.length > 0 && (
          <div className="playhead" ref={playheadRef} style={{ left: PATCH }} />
        )}
      </div>
    </div>
  )
}

type ClipProps = {
  clip: Clip
  track: Track
  pps: number
  snapStep: (t: number) => number
  selected: boolean
  onMove: (trackId: string, clipId: string, start: number) => void
  onTrim: (trackId: string, clipId: string, patch: Partial<Clip>) => void
  onSelect: (id: string | null, additive?: boolean) => void
  onRetrack: (clipId: string, toTrackId: string) => void
  onOpenMidi: (trackId: string, clipId: string) => void
  onFade: (trackId: string, clipId: string, patch: { fadeIn?: number; fadeOut?: number }) => void
}

function ClipView({ clip, track, pps, snapStep, selected, onMove, onTrim, onSelect, onRetrack, onOpenMidi, onFade }: ClipProps) {
  const hex = trackHex(track.color)
  const isMidi = clip.kind === 'midi'
  const widthEarly = Math.max(6, clip.duration * pps)
  const fadeInPx = Math.min(widthEarly - 2, Math.max(0, (clip.fadeIn ?? 0) * pps))
  const fadeOutPx = Math.min(widthEarly - 2, Math.max(0, (clip.fadeOut ?? 0) * pps))
  const notes = clip.notes ?? []
  const peak = isMidi ? 0 : getPeaks(clip.bufferId)?.peak ?? 0
  const peakDb = isMidi
    ? `${notes.length} nota${notes.length === 1 ? '' : 's'}`
    : peak > 0
      ? `${(20 * Math.log10(peak)).toFixed(1).replace('-', '−')} dB`
      : 'mudo'
  const width = Math.max(6, clip.duration * pps)
  const ref = useRef<HTMLDivElement | null>(null)
  const [dragging, setDragging] = useState(false)

  const down = (e: React.PointerEvent) => {
    e.stopPropagation()
    onSelect(clip.id, e.ctrlKey || e.metaKey)
    const startX = e.clientX
    const origin = clip.start
    let lastY = e.clientY
    setDragging(true)
    const move = (ev: PointerEvent) => {
      const dt = (ev.clientX - startX) / pps
      lastY = ev.clientY
      const stepAt = snapStep(origin + dt) || 0.0001
      const snapped = Math.max(0, Math.round((origin + dt) / stepAt) * stepAt)
      onMove(track.id, clip.id, snapped)
    }
    const up = () => {
      setDragging(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      // dropping on another channel moves the clip there
      const lane = document.elementFromPoint(startX + 4, lastY)?.closest('[data-track-id]')
      const to = lane?.getAttribute('data-track-id')
      if (to && to !== track.id) onRetrack(clip.id, to)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div
      ref={ref}
      className={`clip${selected ? ' sel' : ''}${dragging ? ' dragging' : ''}${isMidi ? ' midi' : ''}`}
      style={{ ['--k' as string]: hex, left: clip.start * pps, width }}
      onPointerDown={down}
      onDoubleClick={() => {
        if (isMidi) onOpenMidi(track.id, clip.id)
      }}
      title={
        isMidi
          ? `${clip.name} · take ${clip.take} · ${notes.length} notas · duplo clique abre o piano roll`
          : `${clip.name} · take ${clip.take} · ${fmtShort(clip.duration)}`
      }
    >
      <div
        className="chandle l"
        onPointerDown={(e) => {
          e.stopPropagation()
          const startX = e.clientX
          const o = { start: clip.start, offset: clip.offset, duration: clip.duration }
          const move = (ev: PointerEvent) => {
            const dt = (ev.clientX - startX) / pps
            const d = Math.max(-o.duration + 0.05, Math.min(dt, o.offset))
            const st = snapStep(o.start) || 0.0001
            const snapped = Math.round(d / st) * st
            onTrim(track.id, clip.id, {
              start: o.start + snapped,
              offset: Math.max(0, o.offset + snapped),
              duration: Math.max(0.05, o.duration - snapped),
            })
          }
          const up = () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
        }}
      />
      <div
        className="chandle r"
        onPointerDown={(e) => {
          e.stopPropagation()
          const startX = e.clientX
          const o = { start: clip.start, duration: clip.duration }
          const maxDur = (getBufferDuration(clip.bufferId) || Infinity) - clip.offset
          const move = (ev: PointerEvent) => {
            const dt = (ev.clientX - startX) / pps
            const st = snapStep(o.start + o.duration) || 0.0001
            const snapped = Math.round((o.duration + dt) / st) * st
            onTrim(track.id, clip.id, {
              duration: Math.max(0.05, Math.min(maxDur, snapped)),
            })
          }
          const up = () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
        }}
      />
      {!isMidi && (
        <svg className="fades" width={Math.max(0, width - 2)} height={74} aria-hidden>
          <polygon
            points={`0,0 ${Math.min(width - 2, fadeInPx)},0 0,74`}
            fill="color-mix(in srgb, var(--board) 55%, transparent)"
          />
          <polygon
            points={`${Math.max(0, width - 2 - fadeOutPx)},0 ${width - 2},0 ${width - 2},74`}
            fill="color-mix(in srgb, var(--board) 55%, transparent)"
          />
        </svg>
      )}
      {!isMidi && (
        <>
          <div
            className="fadehandle l"
            style={{ left: Math.max(0, Math.min(width - 2, (clip.fadeIn ?? 0) * pps)) }}
            title="Arraste para o fade de entrada"
            onPointerDown={(e) => {
              e.stopPropagation()
              const startX = e.clientX
              const start = clip.fadeIn ?? 0
              const move = (ev: PointerEvent) => {
                const value = Math.max(0, Math.min(clip.duration / 2, start + (ev.clientX - startX) / pps))
                onFade(track.id, clip.id, { fadeIn: Math.round(value * 1000) / 1000 })
              }
              const up = () => {
                window.removeEventListener('pointermove', move)
                window.removeEventListener('pointerup', up)
              }
              window.addEventListener('pointermove', move)
              window.addEventListener('pointerup', up)
            }}
          />
          <div
            className="fadehandle r"
            style={{ left: Math.max(0, width - 2 - (clip.fadeOut ?? 0) * pps) }}
            title="Arraste para o fade de saída"
            onPointerDown={(e) => {
              e.stopPropagation()
              const startX = e.clientX
              const start = clip.fadeOut ?? 0
              const move = (ev: PointerEvent) => {
                const value = Math.max(0, Math.min(clip.duration / 2, start + (startX - ev.clientX) / pps))
                onFade(track.id, clip.id, { fadeOut: Math.round(value * 1000) / 1000 })
              }
              const up = () => {
                window.removeEventListener('pointermove', move)
                window.removeEventListener('pointerup', up)
              }
              window.addEventListener('pointermove', move)
              window.addEventListener('pointerup', up)
            }}
          />
        </>
      )}
      <div className="chead">
        <span>
          <span className="take">T{clip.take}</span> {clip.name}
          {((clip.pitch ?? 0) !== 0 || (clip.stretch ?? 1) !== 1) && (
            <span className="xf">
              {(clip.pitch ?? 0) !== 0 ? `${clip.pitch! > 0 ? '+' : ''}${clip.pitch}st` : ''}
              {(clip.stretch ?? 1) !== 1 ? ` ${clip.stretch!.toFixed(2)}×` : ''}
            </span>
          )}
        </span>
        <span>{peakDb}</span>
      </div>
      {isMidi ? (
        <div className="mclip" aria-hidden>
          {notes.map((n) => {
            const topPct = Math.max(1, Math.min(94, ((108 - n.pitch) / 87) * 100))
            return (
              <i
                key={n.id}
                style={{
                  left: `${(n.start / Math.max(0.001, clip.duration)) * 100}%`,
                  width: `${Math.max(1.2, (n.duration / Math.max(0.001, clip.duration)) * 100)}%`,
                  top: `${topPct}%`,
                  opacity: 0.45 + n.velocity * 0.55,
                }}
              />
            )
          })}
        </div>
      ) : (
        <Waveform
          bufferId={clip.bufferId}
          hex={hex}
          width={width - 2}
          height={74}
          offset={clip.offset}
          duration={clip.duration}
        />
      )}
    </div>
  )
}

// tiny local helper so the component stays readable

function AutomationLayer({
  track,
  param,
  pps,
  width,
  height,
  onAdd,
  onMove,
  onRemove,
}: {
  track: Track
  param: 'volume' | 'pan'
  pps: number
  width: number
  height: number
  onAdd: (time: number, value: number) => void
  onMove: (pointId: string, time: number, value: number) => void
  onRemove: (pointId: string) => void
}) {
  const env = track.automation?.find((e) => e.param === param)
  const points: AutomationPoint[] = [...(env?.points ?? [])].sort((a, b) => a.time - b.time)
  const max = param === 'volume' ? 1.2 : 1
  const min = param === 'volume' ? 0 : -1

  const yOf = (v: number) => {
    const norm = (v - min) / (max - min)
    return height - 10 - norm * (height - 20)
  }
  const valueOf = (y: number) => {
    const norm = 1 - (y - 10) / (height - 20)
    return Math.max(min, Math.min(max, min + norm * (max - min)))
  }

  const path = points.length
    ? points
        .map((p, i) => `${i === 0 ? 'M' : p.curve === 'hold' ? 'L' : 'L'} ${p.time * pps} ${yOf(p.value)}`)
        .join(' ')
    : ''

  const drag = (p: AutomationPoint) => (e: React.PointerEvent) => {
    e.stopPropagation()
    const target = e.currentTarget as SVGCircleElement
    target.setPointerCapture?.(e.pointerId)
    const rect = (target.ownerSVGElement as SVGSVGElement).getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      const time = Math.max(0, (ev.clientX - rect.left) / pps)
      const value = valueOf(ev.clientY - rect.top)
      onMove(p.id, Math.round(time * 100) / 100, Math.round(value * 1000) / 1000)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <svg
      className="autolayer"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
        const time = Math.max(0, (e.clientX - rect.left) / pps)
        onAdd(Math.round(time * 100) / 100, Math.round(valueOf(e.clientY - rect.top) * 1000) / 1000)
      }}
    >
      <rect x={0} y={0} width={width} height={height} fill="transparent" />
      {points.length > 1 && (
        <path d={path} fill="none" stroke="var(--chalk-2)" strokeWidth="1.5" opacity="0.9" />
      )}
      {points.map((p) => (
        <circle
          key={p.id}
          cx={p.time * pps}
          cy={yOf(p.value)}
          r={4}
          fill="var(--board)"
          stroke="var(--chalk)"
          strokeWidth="1.5"
          style={{ cursor: 'grab' }}
          onPointerDown={drag(p)}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onRemove(p.id)
          }}
        />
      ))}
    </svg>
  )
}
