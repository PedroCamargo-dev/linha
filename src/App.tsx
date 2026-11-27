import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Engine } from './audio/engine'
import { computePeaks, putPeaks } from './audio/peaks'
import { buildDemo } from './audio/demo'
import { Timeline } from './components/Timeline'
import { Transport } from './components/Transport'
import { SeparatorSheet, type DemucsStatus, type StemResult } from './components/SeparatorSheet'
import { emptyProject, newClip, newTrack, projectDuration, slotForStem, uid, trackHex } from './lib/project'
import { barsBeats, clamp, fmtTime } from './lib/format'
import type { Project, Track } from './types'

const STEM_LABEL: Record<string, string> = {
  vocals: 'Vocal',
  drums: 'Bateria',
  bass: 'Baixo',
  other: 'Outros',
}

function prettyName(base: string): string {
  const key = base.toLowerCase()
  return STEM_LABEL[key] ?? base.charAt(0).toUpperCase() + base.slice(1)
}

export default function App() {
  const engineRef = useRef<Engine | null>(null)
  if (!engineRef.current) engineRef.current = new Engine()
  const engine = engineRef.current

  const [project, setProject] = useState<Project>(emptyProject)
  const [playing, setPlaying] = useState(false)
  const [recordingTrack, setRecordingTrack] = useState<string | null>(null)
  const [selectedClip, setSelectedClip] = useState<string | null>(null)
  const [pps, setPps] = useState(34)
  const [metro, setMetro] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [toast, setToast] = useState<{ msg: string; bad?: boolean } | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [device, setDevice] = useState('entrada padrão')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [sampleRate, setSampleRate] = useState(0)

  const [demucs, setDemucs] = useState<DemucsStatus>({ checked: false, available: false })
  const [source, setSource] = useState<{ name: string; path?: string } | null>(null)
  const [model, setModel] = useState('htdemucs')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ phase: string; percent: number } | null>(null)
  const [sepError, setSepError] = useState<string | null>(null)
  const [stems, setStems] = useState<StemResult[] | null>(null)
  const [pending, setPending] = useState<Array<{ stem: string; name: string; data: Uint8Array }> | null>(null)

  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)
  const headRef = useRef<HTMLDivElement | null>(null)
  const posRef = useRef<HTMLSpanElement | null>(null)
  const barRef = useRef<HTMLSpanElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const recJob = useRef<{ rec: MediaRecorder; chunks: Blob[]; start: number; trackId: string } | null>(null)

  const duration = useMemo(() => projectDuration(project.tracks), [project.tracks])
  const anySolo = project.tracks.some((t) => t.solo)

  const say = useCallback((msg: string, bad = false) => {
    setToast({ msg, bad })
    window.setTimeout(() => setToast((t) => (t && t.msg === msg ? null : t)), 4200)
  }, [])

  /* ---------------------------------------------------------- engine sync */

  useEffect(() => {
    engine.sync({
      tracks: project.tracks,
      loop: project.loop,
      bpm: project.bpm,
      beatsPerBar: project.beatsPerBar,
    })
  }, [engine, project.tracks, project.loop, project.bpm, project.beatsPerBar])

  const refreshInputs = useCallback(async () => {
    try {
      const list = await engine.listInputs()
      setDevices(list)
      const named = list.find((d) => d.label)
      if (named?.label) setDevice(named.label)
    } catch {
      /* no permission yet: the default input still works */
    }
  }, [engine])

  useEffect(() => {
    setSampleRate(engine.ctx.sampleRate)
    void refreshInputs()
    const onChange = () => void refreshInputs()
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onChange)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine])

  /* ------------------------------------------------------------- playhead */

  useEffect(() => {
    let raf = 0
    const tick = () => {
      const pos = engine.getPosition()
      const x = pos * pps
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${x}px)`
      if (headRef.current) headRef.current.style.transform = `translateX(${x}px)`
      if (posRef.current) posRef.current.textContent = fmtTime(pos)
      if (barRef.current) barRef.current.textContent = barsBeats(pos, project.bpm, project.beatsPerBar)

      const el = scrollerRef.current
      if (el && engine.playing) {
        const view = el.clientWidth - 208
        if (x > el.scrollLeft + view - 90) el.scrollLeft = x - view * 0.32
        if (x < el.scrollLeft + 12) el.scrollLeft = Math.max(0, x - 40)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, pps, project.bpm, project.beatsPerBar])

  /* ------------------------------------------------------------- transport */

  const togglePlay = useCallback(async () => {
    await engine.resume()
    if (engine.playing) {
      engine.stop()
      setPlaying(false)
    } else {
      await engine.play(engine.getPosition())
      setPlaying(true)
    }
  }, [engine])

  const stopAll = useCallback(() => {
    engine.stop()
    engine.setPosition(0)
    setPlaying(false)
  }, [engine])

  const seek = useCallback(
    (t: number) => {
      engine.setPosition(t)
      if (engine.playing) engine.play(t)
    },
    [engine],
  )

  /* --------------------------------------------------------------- import */

  const ingest = useCallback(
    async (items: Array<{ name: string; data: ArrayBuffer }>) => {
      const created: Track[] = []
      for (const item of items) {
        try {
          const buf = await engine.decode(item.data.slice(0))
          const bufferId = uid('buf')
          engine.putBuffer(bufferId, buf)
          putPeaks(bufferId, computePeaks(buf))
          const base = item.name.replace(/\.[^.]+$/, '')
          const label = prettyName(base)
          const slot = slotForStem(base)
          const track = newTrack({ name: label, color: slot, kind: 'stem', source: 'importado' })
          track.clips.push(newClip(bufferId, label, 0, buf.duration, 1))
          created.push(track)
        } catch {
          say(`Não consegui ler ${item.name}`, true)
        }
      }
      if (created.length) {
        setProject((p) => ({
          ...p,
          tracks: [...p.tracks, ...created],
          name: p.tracks.length === 0 ? created[0].name : p.name,
        }))
      }
    },
    [engine, say],
  )

  const openFiles = useCallback(async () => {
    if (window.linha) {
      const files = await window.linha.openAudio()
      const items: Array<{ name: string; data: ArrayBuffer }> = []
      for (const f of files) {
        if (f.error || !f.data) {
          say(f.error ?? `Falha ao abrir ${f.name}`, true)
          continue
        }
        const buf = f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength)
        items.push({ name: f.name, data: buf as ArrayBuffer })
      }
      await ingest(items)
    } else {
      fileRef.current?.click()
    }
  }, [ingest, say])

  const onFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    const items = await Promise.all(files.map(async (f) => ({ name: f.name, data: await f.arrayBuffer() })))
    await ingest(items)
    e.target.value = ''
  }

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files).filter(
      (f) => f.type.startsWith('audio') || /\.(wav|mp3|flac|ogg|m4a|aiff?|opus)$/i.test(f.name),
    )
    if (!files.length) return
    const items = await Promise.all(files.map(async (f) => ({ name: f.name, data: await f.arrayBuffer() })))
    await ingest(items)
  }

  const loadDemo = useCallback(() => {
    const stemsDemo = buildDemo(engine.ctx)
    const tracks = stemsDemo.map((s) => {
      const bufferId = uid('buf')
      engine.putBuffer(bufferId, s.buffer)
      putPeaks(bufferId, computePeaks(s.buffer))
      const track = newTrack({ name: s.name, color: s.color, kind: 'stem', source: s.source })
      track.volume = s.name === 'Vocal' ? 0.78 : 0.9
      track.clips.push(newClip(bufferId, s.name, 0, s.buffer.duration, 1))
      return track
    })
    setProject({
      ...emptyProject(),
      name: 'Nada a Perder — ensaio',
      bpm: 128,
      tracks,
      loop: { enabled: false, start: 0, end: 2 * (60 / 128) * 4 },
    })
    say('Sessão de exemplo gerada aqui no computador. Áudio sintético, nada baixado.')
  }, [engine, say])

  // dev affordance: ?demo=1 opens the synthetic session, so screenshots and
  // regression comparisons do not need a real file.
  useEffect(() => {
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
      loadDemo()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------------------------------------------------------------- demucs */

  useEffect(() => {
    if (!window.linha) {
      setDemucs({ checked: true, available: false })
      return
    }
    window.linha.demucs.check().then((r) =>
      setDemucs({
        checked: true,
        available: r.available,
        python: r.python,
        version: r.version,
        torch: r.torch,
      }),
    )
    const off = window.linha.demucs.onProgress((p) => setProgress(p))
    return off
  }, [])

  const pickSource = useCallback(async () => {
    if (!window.linha) {
      say('A escolha de arquivo para o Demucs acontece no app instalado.', true)
      return
    }
    const files = await window.linha.openAudio()
    if (files.length) setSource({ name: files[0].name, path: files[0].path })
  }, [say])

  const separate = useCallback(async () => {
    if (!window.linha || !source?.path) return
    setRunning(true)
    setSepError(null)
    setStems(null)
    setPending(null)
    setProgress({ phase: 'starting', percent: 0 })
    const res = await window.linha.demucs.separate({ filePath: source.path, model })
    setRunning(false)
    if (res.ok) {
      setPending(res.stems)
      setStems(res.stems.map((s) => ({ stem: s.stem, name: s.name })))
      say('Stems prontos. Adicione à sessão quando quiser.')
    } else {
      setSepError(res.error)
    }
  }, [model, say, source])

  const addStems = useCallback(async () => {
    if (!pending) return
    await ingest(pending.map((s) => ({ name: s.name, data: s.data.buffer.slice(s.data.byteOffset, s.data.byteOffset + s.data.byteLength) as ArrayBuffer })))
    setPending(null)
    setStems(null)
    setSheetOpen(false)
    say('Quatro canais entraram na sessão.')
  }, [ingest, pending, say])

  const importStems = useCallback(async () => {
    await openFiles()
    setSheetOpen(false)
  }, [openFiles])

  /* ------------------------------------------------------------- recording */

  const stopRecording = useCallback(() => {
    const job = recJob.current
    if (!job) return
    job.rec.stop()
  }, [])

  const toggleRecord = useCallback(async () => {
    if (recJob.current) {
      stopRecording()
      return
    }
    const armed = project.tracks.find((t) => t.armed)
    if (!armed) {
      say('Arme um canal primeiro — clique no ● roxo do canal.', true)
      setSheetOpen(false)
      return
    }
    try {
      const stream = await engine.openInput(deviceId || undefined)
      void refreshInputs()
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : ''
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
      const chunks: Blob[] = []
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data)
      }
      await engine.resume()
      if (!engine.playing) {
        await engine.play(engine.getPosition())
        setPlaying(true)
      }
      const start = engine.getPosition()
      rec.start(200)
      recJob.current = { rec, chunks, start, trackId: armed.id }
      setRecordingTrack(armed.id)
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        const job = recJob.current
        recJob.current = null
        setRecordingTrack(null)
        if (!job) return
        try {
          const buffer = await engine.decodeRecording(new Blob(job.chunks, { type: rec.mimeType }))
          const bufferId = uid('buf')
          engine.putBuffer(bufferId, buffer)
          putPeaks(bufferId, computePeaks(buffer))
          setProject((p) => {
            const tracks = p.tracks.map((t) => {
              if (t.id !== job.trackId) return t
              const take = t.clips.length + 1
              return { ...t, clips: [...t.clips, newClip(bufferId, t.name, job.start, buffer.duration, take)] }
            })
            return { ...p, tracks }
          })
          say('Take gravado no canal armado.')
        } catch {
          say('A gravação saiu, mas o Chromium não conseguiu decodificar o áudio.', true)
        }
      }
    } catch (err) {
      say(`Sem entrada de áudio: ${(err as Error).message}`, true)
    }
  }, [deviceId, engine, project.tracks, refreshInputs, say, stopRecording])

  /* --------------------------------------------------------------- editing */

  const updateTrack = useCallback((id: string, patch: Partial<Track>) => {
    setProject((p) => ({
      ...p,
      tracks: p.tracks.map((t) => {
        // one armed channel at a time: recording always has a single target
        if (patch.armed === true) {
          if (t.id === id) return { ...t, armed: true }
          return t.armed ? { ...t, armed: false } : t
        }
        return t.id === id ? { ...t, ...patch } : t
      }),
    }))
  }, [])

  const moveClip = useCallback((trackId: string, clipId: string, start: number) => {
    setProject((p) => ({
      ...p,
      tracks: p.tracks.map((t) =>
        t.id !== trackId
          ? t
          : { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, start } : c)) },
      ),
    }))
  }, [])

  const addTrack = useCallback(() => {
    const idx = project.tracks.length
    setProject((p) => ({
      ...p,
      tracks: [
        ...p.tracks,
        newTrack({
          name: `Canal ${idx + 1}`,
          color: idx % 6,
          kind: 'instrument',
          source: 'entrada 1',
        }),
      ],
    }))
    say('Canal novo criado. Ligue o ● nele para gravar.')
  }, [project.tracks.length, say])

  const deleteSelected = useCallback(() => {
    if (!selectedClip) return
    setProject((p) => ({
      ...p,
      tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== selectedClip) })),
    }))
    setSelectedClip(null)
  }, [selectedClip])

  /* -------------------------------------------------------------- keyboard */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el && /input|textarea|select/i.test(el.tagName)) return
      if (el?.isContentEditable) return

      switch (e.code) {
        case 'Space':
          e.preventDefault()
          void togglePlay()
          break
        case 'KeyR':
          e.preventDefault()
          void toggleRecord()
          break
        case 'KeyL':
          setProject((p) => ({ ...p, loop: { ...p.loop, enabled: !p.loop.enabled } }))
          break
        case 'KeyK':
          setMetro((m) => {
            engine.setMetronome(!m)
            return !m
          })
          break
        case 'KeyT':
          addTrack()
          break
        case 'Home':
          stopAll()
          break
        case 'Delete':
        case 'Backspace':
          deleteSelected()
          break
        case 'Equal':
        case 'NumpadAdd':
          setPps((v) => clamp(v * 1.25, 8, 180))
          break
        case 'Minus':
        case 'NumpadSubtract':
          setPps((v) => clamp(v / 1.25, 8, 180))
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [addTrack, deleteSelected, engine, stopAll, togglePlay, toggleRecord])

  /* ------------------------------------------------------------------ wheel */

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        setPps((v) => clamp(v * (e.deltaY < 0 ? 1.12 : 0.89), 8, 180))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  /* ------------------------------------------------------------------ render */

  const loopPatch = useCallback(
    (patch: Partial<Project['loop']>) => {
      setProject((p) => ({ ...p, loop: { ...p.loop, ...patch } }))
      if (engine.playing) window.setTimeout(() => engine.play(engine.getPosition()), 0)
    },
    [engine],
  )

  return (
    <div className="app">
      <header className="strip">
        <div className="brand">
          <b>Linha</b>
          <span>estúdio aberto</span>
        </div>

        <div className="session">
          <input
            value={project.name}
            onChange={(e) => setProject((p) => ({ ...p, name: e.target.value }))}
            aria-label="Nome da sessão"
            spellCheck={false}
          />
          <span className="meta">
            {project.tracks.length} canais · {project.bpm} BPM ·{' '}
            {duration > 0 ? fmtTime(duration).slice(0, 5) : 'vazio'}
          </span>
        </div>

        <div className="legend">
          {project.tracks.slice(0, 6).map((t) => (
            <span key={t.id} className={`lg${t.mute ? ' muted' : ''}`}>
              <i style={{ background: trackHex(t.color) }} />
              {t.name}
            </span>
          ))}
        </div>

        <div className="actions">
          <button
            className="btn ghost"
            onClick={() => setHelpOpen((v) => !v)}
            title="Atalhos de teclado"
            aria-label="Atalhos de teclado"
            aria-expanded={helpOpen}
          >
            Atalhos
          </button>
          <button className="btn" onClick={openFiles} title="Abrir áudio do computador">
            Abrir áudio
          </button>
          <button className="btn primary" onClick={() => setSheetOpen(true)}>
            Separar stems
          </button>
        </div>
      </header>

      <div
        className="main"
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragOver(false)
        }}
        onDrop={onDrop}
      >
        <Timeline
          project={{ ...project, duration }}
          pps={pps}
          selectedClip={selectedClip}
          recordingTrack={recordingTrack}
          anySolo={anySolo}
          scrollerRef={scrollerRef}
          playheadRef={playheadRef}
          headRef={headRef}
          onSeek={seek}
          onUpdateTrack={updateTrack}
          onMoveClip={moveClip}
          onSelectClip={setSelectedClip}
          onLoop={loopPatch}
          onAddTrack={addTrack}
          empty={
            project.tracks.length === 0 ? (
              <div className="empty">
                <h2>Uma música entra. Quatro linhas saem. Você toca por cima.</h2>
                <p>
                  Abra um arquivo e o Demucs separa em vocal, bateria, baixo e outros. Ou traga os
                  stems que você já tem — o transporte, o loop e a gravação são os mesmos.
                </p>
                <div className="paths">
                  <button className="btn primary" onClick={openFiles}>
                    Abrir áudio
                  </button>
                  <button className="btn" onClick={() => setSheetOpen(true)}>
                    Separar com Demucs
                  </button>
                  <button className="btn ghost" onClick={loadDemo}>
                    Sessão de exemplo
                  </button>
                </div>
                <div className="hints">
                  <span>arraste um arquivo</span>
                  <span>
                    <b>espaço</b> toca
                  </span>
                  <span>
                    <b>R</b> grava
                  </span>
                  <span>
                    <b>T</b> cria canal
                  </span>
                </div>
              </div>
            ) : null
          }
        />
        {dragOver && <div className="dropzone">solte para importar</div>}
      </div>

      <Transport
        posRef={posRef}
        barRef={barRef}
        engine={engine}
        playing={playing}
        recording={recordingTrack !== null}
        canRecord={project.tracks.some((t) => t.armed)}
        bpm={project.bpm}
        beatsPerBar={project.beatsPerBar}
        loopOn={project.loop.enabled}
        metroOn={metro}
        zoom={pps}
        device={device}
        devices={devices}
        deviceId={deviceId}
        onDevice={setDeviceId}
        sampleRate={sampleRate}
        latencyMs={(engine.ctx.baseLatency || 0) * 1000}
        onPlay={() => void togglePlay()}
        onStop={stopAll}
        onRecord={() => void toggleRecord()}
        onBpm={(v) => setProject((p) => ({ ...p, bpm: v }))}
        onLoop={() => setProject((p) => ({ ...p, loop: { ...p.loop, enabled: !p.loop.enabled } }))}
        onMetro={() =>
          setMetro((m) => {
            engine.setMetronome(!m)
            return !m
          })
        }
        onZoom={(v) => setPps(v)}
      />

      <SeparatorSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        status={demucs}
        onCheck={() => {
          if (!window.linha) return
          window.linha.demucs.check().then((r) =>
            setDemucs({ checked: true, available: r.available, python: r.python, version: r.version, torch: r.torch }),
          )
        }}
        source={source}
        onPickSource={pickSource}
        model={model}
        onModel={setModel}
        running={running}
        progress={progress}
        error={sepError}
        stems={stems}
        onSeparate={separate}
        onCancel={() => {
          void window.linha?.demucs.cancel()
          setRunning(false)
        }}
        onAddStems={addStems}
        onImportStems={importStems}
      />

      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aiff"
        multiple
        className="sr"
        onChange={onFileInput}
      />

      {helpOpen && (
        <>
          <div className="help-backdrop" onPointerDown={() => setHelpOpen(false)} />
          <div className="help" role="dialog" aria-label="Atalhos de teclado">
            <h4>atalhos</h4>
            <dl>
              <dt>espaço</dt>
              <dd>tocar / pausar</dd>
              <dt>R</dt>
              <dd>gravar no canal armado</dd>
              <dt>L</dt>
              <dd>ligar o loop</dd>
              <dt>K</dt>
              <dd>metrônomo</dd>
              <dt>T</dt>
              <dd>novo canal</dd>
              <dt>home</dt>
              <dd>voltar ao início</dd>
              <dt>del</dt>
              <dd>apagar o clipe selecionado</dd>
              <dt>+ −</dt>
              <dd>zoom horizontal</dd>
              <dt>shift + arrastar</dt>
              <dd>marcar o trecho do loop</dd>
            </dl>
          </div>
        </>
      )}

      <div aria-live="polite" role="status">
        {toast && <div className={`toast${toast.bad ? ' bad' : ''}`}>{toast.msg}</div>}
      </div>
    </div>
  )
}
