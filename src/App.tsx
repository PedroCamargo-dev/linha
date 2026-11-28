import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Engine, type Capture } from './audio/engine'
import { computePeaks, putPeaks } from './audio/peaks'
import { buildDemo } from './audio/demo'
import { Timeline, setBufferDurationLookup } from './components/Timeline'
import { PianoRoll } from './components/PianoRoll'
import { Transport } from './components/Transport'
import { SeparatorSheet, type StemResult } from './components/SeparatorSheet'
import { emptyProject, findClip, newClip, newTrack, projectDuration, uid, trackHex } from './lib/project'

type MidiInputLike = {
  name?: string | null
  onmidimessage: ((e: { data: Uint8Array | null; timeStamp: number }) => void) | null
}
type MidiAccessLike = {
  inputs: Map<string, MidiInputLike>
  onstatechange: (() => void) | null
}
import {
  BACKVOCAL_MODEL,
  DRUMSEP_MODEL,
  MODELS,
  labelForStem,
  slotForStem,
  sortStems,
  type RecipeId,
} from './lib/models'
import { clamp, fmtDb, fmtShort, fmtTime } from './lib/format'
import { barsBeatsAt, bpmAt, snapStepAt, tempoPointAt } from './lib/tempo'
import { detectTempoFromBuffer, tempoIsTrustworthy, type BeatGuess } from './lib/beatDetect'
import { DEFAULT_INSTRUMENT, quantizeNotes } from './lib/midi'
import type {
  AutomationPoint,
  Clip,
  CCLane,
  Compressor,
  Instrument,
  Project,
  Send,
  SepCheck,
  SessionPayload,
  MidiNote,
  ExportContainer,
  SnapMode,
  TempoPoint,
  Track,
} from './types'
import { encodeWav, FORMAT_LABEL, type WavDither, type WavFormat } from './lib/wav'
import { measureBuffer, measureRange, renderProject } from './lib/render'
import { DEFAULT_COMPRESSOR } from './lib/sidechain'
import { layoutName, layoutOf, pairCount, panForPair } from './lib/channels'
import { MidiRecorder, type CapturedNote } from './lib/midiRecorder'
import { exportRangeOf } from './lib/range'
import { containerLabel } from './lib/exportFormat'
import { analyzeLoudness, normalizeBuffer } from './lib/loudness'
import { GlitchMonitor, type HealthReport } from './lib/glitch'
import { clampPitch, clampStretch, relengthClip } from './lib/transform'
import {
  ACTION_LABELS,
  DEFAULT_KEYMAP,
  assignBinding,
  bindingFromEvent,
  keyId,
  keymapConflicts,
  normalizeBinding,
  prettyBinding,
} from './lib/keymap'


export default function App() {
  const engineRef = useRef<Engine | null>(null)
  if (!engineRef.current) engineRef.current = new Engine()
  const engine = engineRef.current

  const [project, setProject] = useState<Project>(emptyProject)
  const projectRef = useRef(project)
  projectRef.current = project
  const past = useRef<Project[]>([])
  const future = useRef<Project[]>([])
  const [histVersion, setHistVersion] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [health, setHealth] = useState<HealthReport>({ glitches: 0, maxLagMs: 0, seconds: 0, perMinute: 0 })
  const healthMonitor = useRef(new GlitchMonitor(25))
  const [recordingTrack, setRecordingTrack] = useState<string | null>(null)
  const [selectedClip, setSelectedClip] = useState<string | null>(null)
  const [extraSelected, setExtraSelected] = useState<string[]>([])
  const [pps, setPps] = useState(34)
  const [metro, setMetro] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [bpmHere, setBpmHere] = useState(project.bpm)
  const bpmHereRef = useRef(project.bpm)
  const autoTempoTried = useRef(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [toast, setToast] = useState<{ msg: string; bad?: boolean } | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [inputOffset, setInputOffset] = useState(() => Number(localStorage.getItem('linha:inputOffset') || 0))
  const [calibrating, setCalibrating] = useState(false)
  const [device, setDevice] = useState('entrada padrão')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [sampleRate, setSampleRate] = useState(0)

  const [engines, setEngines] = useState<SepCheck>({ demucs: null, audioSeparator: null })
  const [enginesChecked, setEnginesChecked] = useState(false)
  const [recipe, setRecipe] = useState<RecipeId>('moises')
  const [sepStage, setSepStage] = useState<{ stage: number; total: number } | null>(null)
  const [source, setSource] = useState<{ name: string; path?: string } | null>(null)
  const [model, setModel] = useState('demucs:htdemucs_6s')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ phase: string; percent: number } | null>(null)
  const [sepError, setSepError] = useState<string | null>(null)
  const [stems, setStems] = useState<StemResult[] | null>(null)
  const [pending, setPending] = useState<Array<{ stem: string; name: string; data: Uint8Array }> | null>(null)
  const [cacheMb, setCacheMb] = useState(0)
  const [installing, setInstalling] = useState(false)
  const [recoverable, setRecoverable] = useState<{ name: string; tracks: number; savedAt: number } | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [scripts, setScripts] = useState<string[]>([])
  const [scriptLog, setScriptLog] = useState<string[]>([])
  const [scriptsOpen, setScriptsOpen] = useState(false)
  const [sendsFor, setSendsFor] = useState<string | null>(null)
  const [keymap, setKeymap] = useState<Record<string, string>>(DEFAULT_KEYMAP)
  /** which MIDI clip the piano roll is editing */
  const [midiFor, setMidiFor] = useState<{ trackId: string; clipId: string } | null>(null)
  /** web MIDI input: connection state, devices and the take being recorded */
  const [midiIn, setMidiIn] = useState<{ on: boolean; supported: boolean; devices: string[]; error?: string }>({
    on: false,
    supported: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
    devices: [],
  })
  const [midiRecording, setMidiRecording] = useState(false)
  const [midiQuantize, setMidiQuantize] = useState(true)
  const midiAccess = useRef<MidiAccessLike | null>(null)
  const midiTake = useRef<MidiRecorder | null>(null)
  const midiInRef = useRef(midiIn)
  midiInRef.current = midiIn
  /** export settings: format, dither and whether the menu is open */
  const [exportOpen, setExportOpen] = useState(false)
  const [wavFormat, setWavFormat] = useState<WavFormat>('24')
  const [wavDither, setWavDither] = useState<WavDither>('tpdf')
  const [container, setContainer] = useState<ExportContainer>('wav')
  const [encoders, setEncoders] = useState<{ flac: boolean; mp3: boolean; ogg: boolean }>({
    flac: true,
    mp3: false,
    ogg: false,
  })
  const [exportRange, setExportRange] = useState<'all' | 'loop' | 'punch'>('all')
  const [lufsTarget, setLufsTarget] = useState<'off' | '-14' | '-16' | '-23'>('off')
  const [settingsAt, setSettingsAt] = useState(0)
  /** which action is waiting for a key press in the shortcuts editor */
  const [settingsScope, setSettingsScope] = useState<'global' | 'project'>('global')
  const [capture, setCapture] = useState<string | null>(null)
  const [captureError, setCaptureError] = useState<string | null>(null)
  const [autoTrack, setAutoTrack] = useState<string | null>(null)
  const [autoParam, setAutoParam] = useState<'volume' | 'pan'>('volume')
  const punchTimer = useRef<number | null>(null)
  const loopRecord = useRef(false)
  const toggleRecordRef = useRef<(() => void) | null>(null)
  const [installLog, setInstallLog] = useState('')

  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)
  const headRef = useRef<HTMLDivElement | null>(null)
  const posRef = useRef<HTMLSpanElement | null>(null)
  const barRef = useRef<HTMLSpanElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const recJob = useRef<{ capture: Capture; trackId: string } | null>(null)
  /** synchronous guard: React state is too slow to stop a double click */
  const busy = useRef(false)
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [stretching, setStretching] = useState(false)
  const [monitoring, setMonitoring] = useState(false)
  const [snap, setSnap] = useState<SnapMode>('beat')
  const encoded = useRef(new Map<string, Uint8Array>())
  const baseBuffers = useRef(new Map<string, AudioBuffer>())
  const stretchCache = useRef(new Map<string, string>())
  const transformCache = useRef(new Map<string, string>())
  /** transforms run one after the other: a stepper clicked fast must not race */
  const transformQueue = useRef<Promise<void>>(Promise.resolve())
  const [dirty, setDirty] = useState(false)
  const [sessionPath, setSessionPath] = useState<string | null>(null)
  /** the project object as last written to disk; identity is the dirty check */
  const savedProject = useRef<Project | null>(null)

  useEffect(() => {
    engine.inputOffset = (Number.isFinite(inputOffset) ? inputOffset : 0) / 1000
  }, [engine, inputOffset])

  useEffect(() => {
    setDirty(project !== savedProject.current)
  }, [project])

  /** every mutation goes through here so Ctrl+Z has something to undo */
  const commit = useCallback((updater: (p: Project) => Project) => {
    const prev = projectRef.current
    const next = updater(prev)
    if (next === prev) return
    past.current.push(prev)
    if (past.current.length > 80) past.current.shift()
    future.current = []
    projectRef.current = next
    setProject(next)
    setHistVersion((v) => v + 1)
  }, [])

  const undo = useCallback(() => {
    const prev = past.current.pop()
    if (!prev) return
    future.current.push(projectRef.current)
    projectRef.current = prev
    setProject(prev)
    setHistVersion((v) => v + 1)
    setSelectedClip(null)
  }, [])

  const redo = useCallback(() => {
    const next = future.current.pop()
    if (!next) return
    past.current.push(projectRef.current)
    projectRef.current = next
    setProject(next)
    setHistVersion((v) => v + 1)
  }, [])

  const canUndo = histVersion >= 0 && past.current.length > 0
  const canRedo = histVersion >= 0 && future.current.length > 0

  const duration = useMemo(() => projectDuration(project.tracks), [project.tracks])
  const groupOf = useCallback(
    (t: Track) => (t.group ? project.groups.find((g) => g.id === t.group) : undefined),
    [project.groups],
  )
  const audibleTracks = useMemo(
    () =>
      project.tracks.map((t) => {
        const g = groupOf(t)
        return g ? { ...t, mute: t.mute || g.mute, solo: t.solo || g.solo } : t
      }),
    [groupOf, project.tracks],
  )
  const anySolo = audibleTracks.some((t) => t.solo)

  const say = useCallback((msg: string, bad = false) => {
    setToast({ msg, bad })
    window.setTimeout(() => setToast((t) => (t && t.msg === msg ? null : t)), 4200)
  }, [])

  /* ---------------------------------------------------------- engine sync */

  useEffect(() => {
    setBufferDurationLookup((id) => engine.getBuffer(id)?.duration)
  }, [engine])

  useEffect(() => {
    engine.sync({
      tracks: audibleTracks,
      loop: project.loop,
      bpm: project.bpm,
      beatsPerBar: project.beatsPerBar,
      tempoMap: project.tempoMap,
    })
  }, [audibleTracks, engine, project.loop, project.bpm, project.beatsPerBar, project.tempoMap])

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

  /* --------------------------------------------------------------- saúde */

  useEffect(() => {
    if (!playing) {
      setHealth(healthMonitor.current.report(performance.now()))
      return
    }
    healthMonitor.current.reset()
    const id = window.setInterval(() => {
      healthMonitor.current.push({
        atMs: performance.now(),
        ctxTime: engine.ctx.currentTime,
      })
      setHealth(healthMonitor.current.report(performance.now()))
    }, 250)
    return () => window.clearInterval(id)
  }, [engine, playing])

  /* ------------------------------------------------------------- playhead */

  useEffect(() => {
    let raf = 0
    const tick = () => {
      const pos = engine.getPosition()
      const x = pos * pps
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${x}px)`
      if (headRef.current) headRef.current.style.transform = `translateX(${x}px)`
      if (posRef.current) posRef.current.textContent = fmtTime(pos)
      if (barRef.current) barRef.current.textContent = barsBeatsAt(projectRef.current, pos)
      const bpmNow = Math.round(bpmAt(projectRef.current, pos) * 10) / 10
      if (bpmNow !== bpmHereRef.current) {
        bpmHereRef.current = bpmNow
        setBpmHere(bpmNow)
      }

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

  // the engine stops itself at the end of the arrangement; mirror it in the UI
  useEffect(() => {
    engine.onEnd = () => setPlaying(false)
    return () => {
      engine.onEnd = null
    }
  }, [engine])

  /* ------------------------------------------------------------- transport */

  // the engine owns the clicks; the button only owns the state
  useEffect(() => {
    engine.setMetronome(metro)
  }, [engine, metro])

  const togglePlay = useCallback(async () => {
    await engine.resume()
    if (engine.playing) {
      engine.stop()
      setPlaying(false)
    } else {
      // at the very end of the song, play starts over instead of going nowhere
      const atEnd = !project.loop.enabled && duration > 0 && engine.getPosition() >= duration - 0.005
      await engine.play(atEnd ? 0 : engine.getPosition())
      setPlaying(true)
    }
  }, [duration, engine, project.loop.enabled])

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
    async (items: Array<{ name: string; data: ArrayBuffer; path?: string }>) => {
      await engine.resume()
      const created: Track[] = []
      for (const item of items) {
        try {
          const buf = await engine.decode(item.data.slice(0))
          const bufferId = uid('buf')
          engine.putBuffer(bufferId, buf)
          putPeaks(bufferId, computePeaks(buf))
          const base = item.name.replace(/\.[^.]+$/, '')
          const label = labelForStem(base.toLowerCase())
          const slot = slotForStem(base.toLowerCase())
          const track = newTrack({
            name: label,
            color: slot,
            kind: 'stem',
            source: 'importado',
            sourcePath: (item as { path?: string }).path,
          })
          track.clips.push(newClip(bufferId, label, 0, buf.duration, 1))
          created.push(track)
        } catch {
          say(`Não consegui ler ${item.name}`, true)
        }
      }
      if (created.length) {
        commit((p) => ({ ...p, tracks: [...p.tracks, ...created] }))
        autoTempoTried.current = false
        const withPath = items.find((i) => i.path)
        if (withPath) setSource((prev) => prev ?? { name: withPath.name, path: withPath.path })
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
        items.push({ name: f.name, data: buf as ArrayBuffer, path: f.path } as {
          name: string
          data: ArrayBuffer
          path?: string
        })
      }
      await ingest(items)
    } else {
      fileRef.current?.click()
    }
  }, [ingest, say])

  const onFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    const items = await Promise.all(
      files.map(async (f) => ({
        name: f.name,
        data: await f.arrayBuffer(),
        path: window.linha?.pathForFile?.(f),
      })),
    )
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
    const items = await Promise.all(
      files.map(async (f) => ({
        name: f.name,
        data: await f.arrayBuffer(),
        path: window.linha?.pathForFile?.(f),
      })),
    )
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
    commit(() => ({
      ...emptyProject(),
      name: 'Nada a Perder — ensaio',
      bpm: 128,
      tracks,
      loop: { enabled: false, start: 0, end: 2 * (60 / 128) * 4 },
    }))
    autoTempoTried.current = false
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

  /* ------------------------------------------------------------- engines */

  useEffect(() => {
    if (!window.linha) {
      setEnginesChecked(true)
      return
    }
    void window.linha.sep.check().then((r) => {
      setEngines(r)
      setEnginesChecked(true)
    })
    const off = window.linha.sep.onProgress((p) => {
      if (p.phase === 'install') setInstallLog((p as { message?: string }).message ?? '')
      else setProgress(p)
    })
    void window.linha.sep.cacheSize().then((b) => setCacheMb(b / 1048576))
    return off
  }, [])

  const availableModels = useMemo(
    () => MODELS.filter((m) => (m.backend === 'demucs' ? !!engines.demucs : !!engines.audioSeparator)),
    [engines],
  )

  const pickSource = useCallback(async () => {
    if (!window.linha) {
      say('A escolha de arquivo para separar acontece no app instalado.', true)
      return
    }
    const files = await window.linha.openAudio()
    if (files.length) setSource({ name: files[0].name, path: files[0].path })
  }, [say])

  const decodeStem = useCallback(
    async (item: { data: Uint8Array; stem: string; path?: string; source: string }, start: number) => {
      const bytes = item.data.buffer.slice(item.data.byteOffset, item.data.byteOffset + item.data.byteLength)
      const buf = await engine.decode(bytes as ArrayBuffer)
      const bufferId = uid('buf')
      engine.putBuffer(bufferId, buf)
      putPeaks(bufferId, computePeaks(buf))
      const label = labelForStem(item.stem)
      const track = newTrack({
        name: label,
        color: slotForStem(item.stem),
        kind: 'stem',
        source: item.source,
        sourcePath: item.path,
      })
      // the backing-vocal layer sits 7–10 dB under the lead, so it enters already lifted
      if (item.stem === 'backing_vocals') track.volume = 1.2
      track.clips.push(newClip(bufferId, label, start, buf.duration, 1))
      return track
    },
    [engine],
  )

  const runSeparation = useCallback(async () => {
    if (!window.linha || !source?.path || busy.current) return
    busy.current = true
    setRunning(true)
    setSepError(null)
    setStems(null)
    setPending(null)
    setProgress({ phase: 'starting', percent: 0 })
    try {
      const firstModel = recipe === 'modelo' ? model : 'demucs:htdemucs_6s'
      const total = recipe === 'moises' || recipe === 'drumsep' ? 2 : 1
      setSepStage({ stage: 1, total })
      const one = await window.linha.sep.run({ filePath: source.path, model: firstModel })
      if (!one.ok) {
        setSepError(one.error)
        return
      }

      let all = one.stems

      if (recipe === 'moises') {
        // BVE on the full mix isolates the backing-vocal layer. Measured on two
        // songs: decorrelated from the lead (r≈0.44) and 7–10 dB below it, which
        // is what a chorus layer looks like.
        setSepStage({ stage: 2, total: 2 })
        const two = await window.linha.sep.run({ filePath: source.path, model: BACKVOCAL_MODEL })
        if (two.ok) {
          const back = two.stems.find((s) => s.stem === 'vocals')
          const clean = one.stems.find((s) => s.stem === 'vocals')
          all = [
            ...one.stems.filter((s) => s !== clean),
            ...(clean ? [{ ...clean, stem: 'lead_vocals', name: 'lead_vocals.wav' }] : []),
            ...(back ? [{ ...back, stem: 'backing_vocals', name: 'backing_vocals.wav' }] : []),
          ]
        } else {
          setSepError(`O back-vocal não saiu:\n${two.error}`)
          say('Back-vocal não saiu — os seis stems continuam disponíveis.', true)
        }
      }

      if (recipe === 'drumsep') {
        const drums = one.stems.find((s) => /^(drums|bateria)$/i.test(s.stem))
        if (drums) {
          setSepStage({ stage: 2, total: 2 })
          const two = await window.linha.sep.runBytes({
            data: drums.data,
            name: 'bateria.wav',
            model: DRUMSEP_MODEL,
          })
          if (two.ok) all = [...one.stems.filter((s) => s !== drums), ...two.stems]
          else {
            setSepError(`Os seis stems vieram, mas a bateria não abriu em peças:\n${two.error}`)
            say('Bateria não abriu em peças — os seis stems continuam disponíveis.', true)
          }
        }
      }

      const ordered = sortStems(all)
      setPending(ordered)
      setStems(ordered.map((s) => ({ stem: s.stem, name: s.name })))
      say(
        one.cached
          ? 'Mesmo arquivo, mesmo modelo: vim do cache.'
          : `${all.length} canais prontos. Adicione à sessão quando quiser.`,
      )
      void window.linha.sep.cacheSize().then((b) => setCacheMb(b / 1048576))
    } catch (err) {
      setSepError((err as Error).message)
    } finally {
      setRunning(false)
      setSepStage(null)
      busy.current = false
    }
  }, [model, recipe, say, source])

  const addStems = useCallback(async () => {
    if (!pending || busy.current) return
    busy.current = true
    const items = pending
    // clear first: a second click must find nothing to add
    setPending(null)
    setStems(null)
    setAdding({ done: 0, total: items.length })
    try {
      // decode in parallel: each file is off-thread, and peaks are metered as
      // they land, so the bar still moves
      let done = 0
      const created = await Promise.all(
        items.map(async (item) => {
          const track = await decodeStem({ ...item, source: 'separado' }, 0)
          done += 1
          setAdding({ done, total: items.length })
          return track
        }),
      )
      commit((p) => ({ ...p, tracks: [...p.tracks, ...created] }))
      setSheetOpen(false)
      say(`${created.length} canais entraram na sessão.`)
    } catch (err) {
      say(`Falha ao adicionar: ${(err as Error).message}`, true)
    } finally {
      setAdding(null)
      busy.current = false
    }
  }, [decodeStem, pending, say])

  const importStems = useCallback(async () => {
    await openFiles()
    setSheetOpen(false)
  }, [openFiles])

  const reSeparate = useCallback(
    async (trackId: string, modelId: string) => {
      const track = project.tracks.find((t) => t.id === trackId)
      if (!window.linha || !track?.sourcePath) {
        say('Este canal não tem arquivo em disco para re-separar.', true)
        return
      }
      if (busy.current) return
      busy.current = true
      setRunning(true)
      setSepError(null)
      setSepStage({ stage: 1, total: 1 })
      setProgress({ phase: 'starting', percent: 0 })
      try {
        const res = await window.linha.sep.run({ filePath: track.sourcePath, model: modelId })
        if (!res.ok) {
          setSepError(res.error)
          return
        }
        const at = track.clips[0]?.start ?? 0
        const created: Track[] = []
        for (const s of sortStems(res.stems)) {
          created.push(await decodeStem({ ...s, source: 'reseparado' }, at))
        }
        commit((p) => ({
          ...p,
          tracks: [...p.tracks.filter((t) => t.id !== trackId), ...created],
        }))
        say(`${track.name} virou ${created.length} canais.`)
        void window.linha.sep.cacheSize().then((b) => setCacheMb(b / 1048576))
      } catch (err) {
        setSepError((err as Error).message)
      } finally {
        setRunning(false)
        setSepStage(null)
        busy.current = false
      }
    },
    [decodeStem, project.tracks, say],
  )

  /* ------------------------------------------------------------- recording */

  const calibrate = useCallback(async () => {
    setCalibrating(true)
    try {
      const { ms, confident, peak } = await engine.calibrateInput(deviceId || undefined)
      if (!confident) {
        const hint = engine.inputLatencyEstimate()
        say(
          peak < 0.004
            ? 'Nada chegou na entrada. Confira o cabo e a interface escolhida.'
            : hint > 0
              ? `Não achei os cliques (a entrada ouviu outra coisa). O driver informa ${hint} ms — digite esse valor em lat.`
              : 'Não achei os cliques. Se a entrada é guitarra, ela não escuta a saída: digite a latência à mão.',
          true,
        )
      } else {
        setInputOffset(ms)
        localStorage.setItem('linha:inputOffset', String(ms))
        say(`Latência de entrada: ${ms} ms. Os takes passam a entrar com essa compensação.`)
      }
    } catch (err) {
      say(`Não consegui medir: ${(err as Error).message}`, true)
    } finally {
      setCalibrating(false)
    }
  }, [deviceId, engine, say])

  const toggleRecord = useCallback(async () => {
    // ---- stop: the raw PCM take becomes a clip, compensated by the measured latency
    if (recJob.current) {
      if (punchTimer.current) {
        window.clearTimeout(punchTimer.current)
        punchTimer.current = null
      }
      const job = recJob.current
      recJob.current = null
      setRecordingTrack(null)
      try {
        const { buffer, startCtxTime } = await job.capture.stop()
        const bufferId = uid('buf')
        engine.putBuffer(bufferId, buffer)
        putPeaks(bufferId, computePeaks(buffer))

        const landing = engine.positionAt(startCtxTime) - engine.inputOffset
        let start = landing
        let clipOffset = 0
        let dur = buffer.duration
        if (start < 0) {
          clipOffset = -start
          dur += start
          start = 0
        }
        const loop = projectRef.current.loop
        const takeName =
          projectRef.current.tracks.find((t) => t.id === job.trackId)?.name ?? 'take'
        if (loopRecord.current && loop.enabled && loop.end > loop.start) {
          const len = loop.end - loop.start
          const firstOffset = loop.start - landing
          const clipList: Clip[] = []
          let index = 0
          for (;;) {
            const offset = firstOffset + index * len
            if (offset >= buffer.duration - 0.03) break
            const from = Math.max(0, offset)
            const duration = Math.min(len, buffer.duration - from)
            if (duration < 0.05) break
            clipList.push({
              ...newClip(bufferId, takeName, loop.start, duration, 0),
              offset: from,
            })
            index += 1
            if (index > 64) break
          }
          if (!clipList.length) {
            say('Nenhuma passada completa entrou no loop.', true)
            return
          }
          commit((p) => ({
            ...p,
            tracks: p.tracks.map((t) => {
              if (t.id !== job.trackId) return t
              const base = t.clips.length
              return {
                ...t,
                clips: [
                  ...t.clips,
                  ...clipList.map((c, i) => ({ ...c, take: base + i + 1 })),
                ],
              }
            }),
          }))
          loopRecord.current = false
          say(`${clipList.length} takes no loop, empilhados em ${loop.start.toFixed(2)} s.`)
          return
        }

        const punchNow = projectRef.current.punch
        ;(window as unknown as Record<string, unknown>).__take = {
          landing: Math.round(landing * 1000) / 1000,
          start: Math.round(start * 1000) / 1000,
          dur: Math.round(dur * 1000) / 1000,
          offset: Math.round(clipOffset * 1000) / 1000,
          punch: punchNow,
          transport: engine.debugTransport(),
          captureStart: Math.round(startCtxTime * 1000) / 1000,
        }
        if (punchNow.enabled && punchNow.out > punchNow.in) {
          const takeEnd = start + dur
          const from = Math.max(start, punchNow.in)
          const to = Math.min(takeEnd, punchNow.out)
          if (to - from < 0.03) {
            say('Take caiu fora da janela de punch — descartado.', true)
            return
          }
          // the head that falls before the punch point is discarded, not moved
          clipOffset += from - start
          dur = to - from
          start = from
        }
        if (dur <= 0.05) {
          say('O take saiu vazio — confira se a entrada escolhida tem sinal.', true)
          return
        }

        commit((p) => ({
          ...p,
          tracks: p.tracks.map((t) => {
            if (t.id !== job.trackId) return t
            const take = t.clips.length + 1
            const clip = newClip(bufferId, t.name, start, dur, take)
            clip.offset = clipOffset
            return { ...t, clips: [...t.clips, clip] }
          }),
        }))
        say(`Take gravado · ${fmtShort(dur)} · compensação ${inputOffset.toFixed(1)} ms`)
      } catch (err) {
        say(`Falha ao fechar o take: ${(err as Error).message}`, true)
      }
      return
    }

    // ---- start
    const armed = project.tracks.find((t) => t.armed)
    if (!armed) {
      say('Arme um canal primeiro — clique no ● do canal.', true)
      return
    }
    try {
      const loopNow = projectRef.current.loop
      loopRecord.current = !!(loopNow.enabled && loopNow.end > loopNow.start)
      if (!engine.playing) {
        if (loopRecord.current) {
          engine.setPosition(loopNow.start)
        } else {
          const punch = projectRef.current.punch
          if (punch.enabled && punch.out > punch.in) {
            const at = engine.getPosition()
            if (at < punch.in - 0.001 || at >= punch.out) engine.setPosition(punch.in)
          }
        }
        say(
          loopRecord.current
            ? `Gravando no loop ${loopNow.start.toFixed(1)}–${loopNow.end.toFixed(1)} — cada passada é um take.`
            : `Contando ${project.beatsPerBar} tempos…`,
        )
        await engine.countIn(project.beatsPerBar)
      }
      const capture = await engine.startCapture(armed.inputId || deviceId || undefined)
      void refreshInputs()
      await engine.resume()
      if (!engine.playing) {
        await engine.play(engine.getPosition())
        setPlaying(true)
      }
      recJob.current = { capture, trackId: armed.id }
      setRecordingTrack(armed.id)

      const punch = projectRef.current.punch
      if (punchTimer.current) window.clearTimeout(punchTimer.current)
      if (!loopRecord.current && punch.enabled && punch.out > punch.in) {
        const remaining = Math.max(120, (punch.out - engine.getPosition()) * 1000)
        punchTimer.current = window.setTimeout(() => {
          punchTimer.current = null
          toggleRecordRef.current?.()
        }, remaining)
      }
    } catch (err) {
      say(`Sem entrada de áudio: ${(err as Error).message}`, true)
    }
  }, [commit, deviceId, engine, inputOffset, project.beatsPerBar, project.tracks, refreshInputs, say])

  /* ---------------------------------------------------------- input monitor */

  useEffect(() => {
    const armed = project.tracks.find((t) => t.armed)
    if (!armed) {
      engine.closeInputMonitor()
      return
    }
    engine.closeInputMonitor()
    engine.openInputMonitor(armed.inputId || deviceId || undefined).catch(() => {
      /* no device: the meter just stays at zero */
    })
  }, [deviceId, engine, project.tracks])

  useEffect(() => {
    engine.setInputMonitoring(monitoring)
    return () => engine.setInputMonitoring(false)
  }, [engine, monitoring])

  toggleRecordRef.current = () => void toggleRecord()

  /* ---------------------------------------------------------------- speed */

  const applySpeed = useCallback(
    async (target: number) => {
      if (!window.linha || busy.current || target === speed) return
      const factor = speed / target // how much longer every second becomes
      busy.current = true
      setStretching(true)
      if (engine.playing) {
        engine.stop()
        setPlaying(false)
      }
      try {
        const baseOf = (c: Clip) => c.baseBufferId ?? c.bufferId
        const ids = new Set<string>()
        for (const t of project.tracks) for (const c of t.clips) ids.add(baseOf(c))
        for (const id of ids) {
          if (baseBuffers.current.has(id)) continue
          const buf = engine.getBuffer(id)
          if (buf) baseBuffers.current.set(id, buf)
        }

        const mapped = new Map<string, string>()
        for (const id of ids) {
          if (target === 1) {
            mapped.set(id, id)
            continue
          }
          const key = `${id}@${target}`
          const hit = stretchCache.current.get(key)
          if (hit && engine.hasBuffer(hit)) {
            mapped.set(id, hit)
            continue
          }
          const base = baseBuffers.current.get(id)
          if (!base) continue
          const res = await window.linha.audio.stretch({ data: encodeWav(base), factor: target })
          if (!res.ok) {
            say(res.error, true)
            return
          }
          const bytes = res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.byteLength)
          const buf = await engine.decode(bytes as ArrayBuffer)
          const newId = uid('buf')
          engine.putBuffer(newId, buf)
          putPeaks(newId, computePeaks(buf))
          stretchCache.current.set(key, newId)
          mapped.set(id, newId)
        }

        commit((p) => ({
          ...p,
          bpm: Math.round((p.bpm / factor) * 100) / 100,
          loop: { ...p.loop, start: p.loop.start * factor, end: p.loop.end * factor },
          tracks: p.tracks.map((t) => ({
            ...t,
            clips: t.clips.map((c) => {
              const base = baseOf(c)
              return {
                ...c,
                baseBufferId: base,
                bufferId: mapped.get(base) ?? c.bufferId,
                start: c.start * factor,
                offset: c.offset * factor,
                duration: c.duration * factor,
              }
            }),
          })),
        }))
        engine.setPosition(engine.getPosition() * factor)
        setSpeed(target)
        say(
          target === 1
            ? 'Velocidade normal, tom preservado.'
            : `${Math.round(target * 100)}% sem mudar o tom.`,
        )
      } catch (err) {
        say(`Não consegui desacelerar: ${(err as Error).message}`, true)
      } finally {
        setStretching(false)
        busy.current = false
      }
    },
    [engine, project.tracks, say, speed],
  )

  /* ---------------------------------------------------------------- export */

  const exportMix = useCallback(
    async (
      overridePath?: string,
      opts?: {
        format?: WavFormat
        dither?: WavDither
        container?: ExportContainer
        range?: { from: number; to: number }
        lufs?: number | null
      },
    ) => {
      if (!window.linha) {
        say('Exportar acontece no app instalado.', true)
        return
      }
      if (busy.current) return
      const p0 = projectRef.current
      const end = projectDuration(p0.tracks)
      if (!end) {
        say('Não há áudio para exportar.', true)
        return
      }
      const range = opts?.range ?? exportRangeOf(p0, exportRange)
      const target = opts?.container ?? container
      const format = opts?.format ?? wavFormat
      const dither = opts?.dither ?? wavDither
      const lufs = opts?.lufs ?? (lufsTarget === 'off' ? null : Number(lufsTarget))
      if (target !== 'wav' && target !== 'flac' && !encoders[target]) {
        say(`Sem encoder ${target.toUpperCase()} neste ffmpeg — exporte WAV ou FLAC.`, true)
        return
      }
      busy.current = true
      try {
        const buffers = new Map<string, AudioBuffer>()
        for (const track of p0.tracks) {
          for (const clip of track.clips) {
            const buffer = engine.getBuffer(clip.bufferId)
            if (buffer) buffers.set(clip.bufferId, buffer)
          }
        }
        const started = performance.now()
        const rendered = await renderProject({
          project: p0,
          buffers,
          sampleRate: engine.ctx.sampleRate,
          duration: range ? range.to - range.from : end,
          range,
          tail: range ? 0.02 : 0.2,
          scope: { type: 'mix' },
        })
        const norm = lufs == null ? null : normalizeBuffer(rendered, lufs)
        const channels: Float32Array[] = []
        for (let c = 0; c < rendered.numberOfChannels; c++) channels.push(rendered.getChannelData(c))
        const report = analyzeLoudness(channels, rendered.sampleRate)
        let bytes = encodeWav(rendered, {
          format: target !== 'wav' && format === '32f' ? '24' : format,
          dither,
        })
        if (target !== 'wav') {
          const enc = await window.linha.audio.encode({ data: bytes, format: target })
          if (!enc.ok) {
            say(enc.error, true)
            return
          }
          bytes = enc.bytes
        }
        const res = await window.linha.audio.export({
          bytes,
          name: p0.name.replace(/[\/]/g, '-'),
          path: overridePath,
          ext: target,
        })
        if (res) {
          const { peak } = measureBuffer(rendered)
          const secs = (performance.now() - started) / 1000
          const size = res.size >= 1048576 ? `${(res.size / 1048576).toFixed(1)} MB` : `${Math.round(res.size / 1024)} KB`
          say(
            `${containerLabel(target)} · fonte ${FORMAT_LABEL[format]}${dither === 'tpdf' && format !== '32f' ? ' + dither' : ''}` +
              `${range ? ` · trecho ${range.from.toFixed(2)}–${range.to.toFixed(2)} s` : ''} · ` +
              `${size} · pico ${(20 * Math.log10(Math.max(1e-6, peak))).toFixed(1)} dB · ` +
              (norm
                ? `LUFS ${norm.measured.toFixed(1)} → ${norm.achieved.toFixed(1)} (ganho ${norm.appliedDb >= 0 ? '+' : ''}${norm.appliedDb.toFixed(1)} dB${norm.limited ? ', limitado pelo teto' : ''}) · `
                : `LUFS ${report.integrated.toFixed(1)} · `) +
              `TP ${report.truePeak.toFixed(1)} dBTP · LRA ${report.lra.toFixed(1)} LU · ` +
              `render ${secs.toFixed(2)} s para ${rendered.duration.toFixed(2)} s`,
          )
        }
      } catch (err) {
        say(`Não consegui exportar: ${(err as Error).message}`, true)
      } finally {
        busy.current = false
      }
    },
    [container, encoders, engine, exportRange, lufsTarget, say, wavDither, wavFormat],
  )

  const exportStems = useCallback(
    async (overrideDir?: string, opts?: { format?: WavFormat; dither?: WavDither }) => {
      if (!window.linha) return
      if (busy.current) return
      const end = projectDuration(project.tracks)
      if (!end) {
        say('Não há áudio para exportar.', true)
        return
      }
      const format = opts?.format ?? wavFormat
      const dither = opts?.dither ?? wavDither
      const source0 = projectRef.current
      const range = exportRangeOf(source0, exportRange)
      if (container !== 'wav' && container !== 'flac' && !encoders[container]) {
        say(`Sem encoder ${container.toUpperCase()} neste ffmpeg — exporte WAV ou FLAC.`, true)
        return
      }
      busy.current = true
      try {
        const source = projectRef.current
        const buffers = new Map<string, AudioBuffer>()
        for (const track of source.tracks) {
          for (const clip of track.clips) {
            const buffer = engine.getBuffer(clip.bufferId)
            if (buffer) buffers.set(clip.bufferId, buffer)
          }
        }
        const files: Array<{ name: string; bytes: Uint8Array }> = []
        let index = 0
        const started = performance.now()
        for (const track of source.tracks) {
          index += 1
          if (track.mute) continue
          const rendered = await renderProject({
            project: source,
            buffers,
            sampleRate: engine.ctx.sampleRate,
            duration: range ? range.to - range.from : end,
            range,
            tail: range ? 0.02 : 0.15,
            scope: { type: 'track', trackId: track.id },
          })
          const safe = track.name.replace(/[\\/:*?"<>|]/g, '-')
          const lufs = lufsTarget === 'off' ? null : Number(lufsTarget)
          if (lufs != null) normalizeBuffer(rendered, lufs)
          let bytes = encodeWav(rendered, {
            format: container !== 'wav' && format === '32f' ? '24' : format,
            dither,
          })
          if (container !== 'wav') {
            const enc = await window.linha.audio.encode({ data: bytes, format: container })
            if (!enc.ok) {
              say(enc.error, true)
              return
            }
            bytes = enc.bytes
          }
          files.push({
            name: `${String(index).padStart(2, '0')} ${safe}`,
            bytes,
          })
        }
        if (!files.length) {
          say('Todos os canais estão mudos.', true)
          return
        }
        const res = await window.linha.audio.exportStems({
          files,
          name: project.name,
          dir: overrideDir,
          ext: container,
        })
        if (res) {
          const secs = (performance.now() - started) / 1000
          say(
            `${res.files} stems ${containerLabel(container)} em ${res.path.split('/').pop()}/ · ` +
              `render ${secs.toFixed(2)} s`,
          )
        }
      } catch (err) {
        say(`Não consegui exportar: ${(err as Error).message}`, true)
      } finally {
        busy.current = false
      }
    },
    [container, encoders, engine, exportRange, lufsTarget, project.name, project.tracks, say, wavDither, wavFormat],
  )

  /* --------------------------------------------------------------- session */

  const buildPayload = useCallback((): SessionPayload => {
    const audio: Array<{ key: string; bytes: Uint8Array }> = []
    const seen = new Set<string>()
    for (const t of project.tracks) {
      for (const c of t.clips) {
        // transformed clips are saved as their base audio plus pitch/stretch
        const id = c.baseBufferId ?? c.bufferId
        if (seen.has(id)) continue
        seen.add(id)
        const buf = engine.getBuffer(id)
        if (!buf) continue
        let bytes = encoded.current.get(id)
        if (!bytes) {
          bytes = encodeWav(buf)
          encoded.current.set(id, bytes)
        }
        audio.push({ key: id, bytes })
      }
    }
    return {
      name: project.name,
      bpm: project.bpm,
      beatsPerBar: project.beatsPerBar,
      loop: project.loop,
      punch: project.punch,
      groups: project.groups,
      markers: project.markers,
      tempoMap: project.tempoMap,
      inputOffset,
      audio,
      tracks: project.tracks.map((t) => ({
        ...t,
        clips: t.clips.map((c) => ({ ...c, buffer: c.baseBufferId ?? c.bufferId })),
      })),
    }
  }, [engine, inputOffset, project])

  const saveSession = useCallback(
    async (saveAs = false, overridePath?: string, quiet = false) => {
    if (!window.linha) {
      say('Salvar sessão acontece no app instalado.', true)
      return
    }
      if (saving) return
      setSaving(true)
      try {
      const audio: Array<{ key: string; bytes: Uint8Array }> = []
      const seen = new Set<string>()
      for (const t of project.tracks) {
        for (const c of t.clips) {
          const id = c.baseBufferId ?? c.bufferId
          if (seen.has(id)) continue
          seen.add(id)
          const buf = engine.getBuffer(id)
          if (buf) audio.push({ key: id, bytes: encodeWav(buf) })
        }
      }
      const payload: SessionPayload = {
        name: project.name,
        bpm: project.bpm,
        beatsPerBar: project.beatsPerBar,
        loop: project.loop,
        punch: project.punch,
        groups: project.groups,
        markers: project.markers,
        tempoMap: project.tempoMap,
        inputOffset,
        speed: 1,
        audio,
        tracks: project.tracks.map((t) => ({
          ...t,
          clips: t.clips.map((c) => ({ ...c, buffer: c.baseBufferId ?? c.bufferId })),
        })),
      }
      const target = overridePath ?? (saveAs ? undefined : sessionPath ?? undefined)
      const res = await window.linha.saveSession(payload, { path: target })
      if (res) {
        savedProject.current = projectRef.current
        setDirty(false)
        setSessionPath(res.path)
        if (!quiet) say(`Sessão salva · ${res.files} áudio(s) · ${res.path.split('/').pop()}`)
      }
    } catch (err) {
      say(`Não consegui salvar: ${(err as Error).message}`, true)
      } finally {
        setSaving(false)
      }
    },
    [buildPayload, say, saving, sessionPath],
  )

  const applyTheme = useCallback((theme: Record<string, string>) => {
    const root = document.documentElement
    for (const [rawKey, value] of Object.entries(theme)) {
      if (typeof value !== 'string' || !value.trim()) continue
      const name = rawKey.startsWith('--') ? rawKey : `--${rawKey}`
      if (!/^--[a-z0-9-]+$/i.test(name)) continue
      root.style.setProperty(name, value.trim())
    }
  }, [])

  const applySessionFile = useCallback(
    async (res: NonNullable<Awaited<ReturnType<NonNullable<typeof window.linha>['openSession']>>>) => {
    try {
      await engine.resume()
      const bufferFor = new Map<string, string>()
      const pathFor = new Map<string, string>()
      for (const f of res.files) {
        if (!f.data) continue
        const bytes = f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength)
        const buf = await engine.decode(bytes as ArrayBuffer)
        const id = uid('buf')
        engine.putBuffer(id, buf)
        putPeaks(id, computePeaks(buf))
        bufferFor.set(f.rel, id)
        pathFor.set(f.rel, f.path)
      }

      const tracks: Track[] = []
      for (const t of res.session.tracks) {
        const clips: Clip[] = []
        for (const c of t.clips) {
          if (c.kind === 'midi' || c.notes) {
            clips.push({
              id: c.id || uid('clip'),
              kind: 'midi',
              bufferId: '',
              name: c.name,
              start: c.start,
              offset: c.offset,
              duration: c.duration,
              take: c.take,
              notes: c.notes ?? [],
              cc: c.cc ?? [],
            })
            continue
          }
          const bufferId = c.file ? bufferFor.get(c.file) : undefined
          if (!bufferId) continue
          clips.push({
            id: c.id || uid('clip'),
            bufferId,
            baseBufferId: bufferId,
            name: c.name,
            start: c.start,
            offset: c.offset,
            duration: c.duration,
            take: c.take,
            pitch: c.pitch ?? 0,
            stretch: c.stretch ?? 1,
            fadeIn: c.fadeIn,
            fadeOut: c.fadeOut,
            channel: c.channel ?? 0,
          })
        }
        const firstFile = t.clips.find((c) => c.file)?.file
        tracks.push({
          ...t,
          armed: false,
          clips,
          sourcePath: firstFile ? pathFor.get(firstFile) : undefined,
        })
      }

      // clips with pitch/stretch were saved as their base audio: rebuild the
      // processed buffer once, on open
      const rebuilt = new Map<string, string>()
      for (const t of tracks) {
        for (const c of t.clips) {
          const pitch = c.pitch ?? 0
          const stretch = c.stretch ?? 1
          if (c.kind === 'midi' || (!pitch && stretch === 1)) continue
          const baseId = c.baseBufferId ?? c.bufferId
          const base = engine.getBuffer(baseId)
          if (!base || !window.linha) continue
          const key = `${baseId}@${pitch}@${stretch}`
          const done = rebuilt.get(key)
          if (done) {
            c.bufferId = done
            continue
          }
          try {
            const out = await window.linha.audio.transform({
              data: encodeWav(base),
              semitones: pitch,
              stretch,
            })
            if (!out.ok) {
              say(`Clipe voltou ao original: ${out.error}`, true)
              continue
            }
            const bytes = out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength)
            const buf = await engine.decode(bytes as ArrayBuffer)
            const id = uid('buf')
            engine.putBuffer(id, buf)
            putPeaks(id, computePeaks(buf))
            rebuilt.set(key, id)
            c.bufferId = id
          } catch (err) {
            say(`Transformação não recriada: ${(err as Error).message}`, true)
          }
        }
      }

      const loaded: Project = {
        name: res.session.name,
        bpm: res.session.bpm,
        beatsPerBar: res.session.beatsPerBar,
        loop: res.session.loop,
        punch: res.session.punch ?? { enabled: false, in: 0, out: 4 },
        tracks,
        groups: res.session.groups ?? [],
        markers: res.session.markers ?? [],
        tempoMap: res.session.tempoMap ?? [],
        duration: projectDuration(tracks),
      }
      past.current = []
      future.current = []
      autoTempoTried.current = false
      projectRef.current = loaded
      savedProject.current = loaded
      setProject(loaded)
      if (typeof res.session.inputOffset === 'number') setInputOffset(res.session.inputOffset)
      setSelectedClip(null)
      setDirty(false)
      setSessionPath(res.path)
      const cfg = await window.linha?.settings.loadFor(res.path)
      if (cfg) {
        setKeymap({ ...DEFAULT_KEYMAP, ...cfg.keymap })
        applyTheme(cfg.theme)
        setSettingsScope(cfg.scope)
      }
      say(`${tracks.length} canais carregados de ${res.path.split('/').pop()}`)
      return true
    } catch (err) {
      say(`Sessão corrompida: ${(err as Error).message}`, true)
      return false
    }
    },
    [applyTheme, engine, say],
  )

  const openSession = useCallback(
    async (overridePath?: string) => {
      if (!window.linha) return
      const res = await window.linha.openSession(overridePath ? { path: overridePath } : undefined)
      if (res) await applySessionFile(res)
    },
    [applySessionFile],
  )

  const recoverSession = useCallback(async () => {
    if (!window.linha) return
    try {
      const info = await window.linha.recovery.load()
      if (!info) {
        say('Não há sessão para recuperar.', true)
        return
      }
      // reuse the proven loader: same code path as Abrir
      setRecovering(true)
      await openSession(info.path)
      await window.linha.recovery.clear()
      setRecoverable(null)
      say('Sessão recuperada. Salve para guardar de vez.')
    } catch (err) {
      say(`Falha ao recuperar: ${(err as Error).message}`, true)
    } finally {
      setRecovering(false)
    }
  }, [openSession, say])

  const discardRecovery = useCallback(async () => {
    await window.linha?.recovery.clear()
    setRecoverable(null)
  }, [])

  // dev-only probe, so the recording and seek maths can be measured from outside
  useEffect(() => {
    if (import.meta.env.DEV) {
      ;(window as unknown as Record<string, unknown>).__linha = {
        engine,
        position: () => engine.getPosition(),
        inputOffset: () => engine.inputOffset,
        saveTo: (p: string) => saveSession(false, p),
        autosave: () => saveSession(false, sessionPath ?? undefined, true),
        recoveryNow: () =>
          window.linha?.recovery.save(buildPayload(), { sourcePath: sessionPath ?? undefined }),
        recoveryCheck: () => window.linha?.recovery.check(),
        recover: () => recoverSession(),
        project: () => projectRef.current,
        level: (id: string) => engine.trackLevel(id),
        params: (id: string) => engine.debugParams(id),
        segments: (id: string) => engine.debugSegments(id),
        beats: (a: number, b: number) => engine.debugBeats(a, b),
        setLoopRange: (a: number, b: number) =>
          commit((p) => ({ ...p, loop: { enabled: true, start: a, end: b } })),
        recState: () => ({
          job: !!recJob.current,
          timer: punchTimer.current,
          punch: projectRef.current.punch,
          pos: engine.getPosition(),
          playing: engine.playing,
        }),
        setAutomation: (trackId: string, param: 'volume' | 'pan', points: Array<{ time: number; value: number }>) =>
          commit((p) => ({
            ...p,
            tracks: p.tracks.map((t) =>
              t.id === trackId
                ? {
                    ...t,
                    automation: [
                      ...(t.automation ?? []).filter((e) => e.param !== param),
                      {
                        param,
                        points: points.map((pt) => ({ ...pt, id: uid('pt'), curve: 'linear' as const })),
                      },
                    ],
                  }
                : t,
            ),
          })),
        exportTo: (p: string) => exportMix(p),
        openFrom: (p: string) => openSession(p),
      }
    }
  }, [buildPayload, engine, exportMix, openSession, recoverSession, saveSession, sessionPath])

  useEffect(() => {
    if (!dirty || !window.linha) return
    const id = window.setInterval(() => {
      // a session already on disk is referenced, not copied: no duplicated audio
      void window.linha?.recovery.save(buildPayload(), {
        sourcePath: sessionPath ?? undefined,
      })
    }, 120000)
    return () => window.clearInterval(id)
  }, [buildPayload, dirty, sessionPath])

  const loadSettings = useCallback(async () => {
    if (!window.linha) return
    const cfg = await window.linha.settings.reload()
    setKeymap({ ...DEFAULT_KEYMAP, ...cfg.keymap })
    applyTheme(cfg.theme)
    setSettingsAt((n) => n + 1)
  }, [applyTheme])

  const resetKeymap = useCallback(async () => {
    setCapture(null)
    setCaptureError(null)
    setKeymap({ ...DEFAULT_KEYMAP })
    await window.linha?.settings.saveKeymap(
      DEFAULT_KEYMAP,
      settingsScope === 'project' ? sessionPath ?? undefined : undefined,
    )
    say(settingsScope === 'project' ? 'Atalhos de fábrica neste projeto.' : 'Atalhos de fábrica restaurados.')
  }, [say, sessionPath, settingsScope])

  useEffect(() => {
    if (!capture) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setCapture(null)
        setCaptureError(null)
        return
      }
      const binding = bindingFromEvent(e)
      if (!binding) return
      const res = assignBinding(keymap, capture, binding)
      if (!res.ok) {
        setCaptureError(
          `${prettyBinding(binding)} já é "${res.conflict.label}" — escolha outra tecla ou cancele com Esc.`,
        )
        return
      }
      setKeymap(res.keymap)
      setCapture(null)
      setCaptureError(null)
      void window.linha?.settings.saveKeymap(res.keymap, settingsScope === 'project' ? sessionPath ?? undefined : undefined)
      say(`${prettyBinding(binding)} → ${ACTION_LABELS[capture] ?? capture}`)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capture, keymap, say, sessionPath, settingsScope])

  useEffect(() => {
    if (!window.linha) return
    void window.linha.audio.encoders().then((e) => setEncoders({ flac: e.flac, mp3: e.mp3, ogg: e.ogg }))
    void window.linha.recovery.check().then(setRecoverable)
    void window.linha.settings.load().then((cfg) => {
      setKeymap({ ...DEFAULT_KEYMAP, ...cfg.keymap })
      applyTheme(cfg.theme)
    })
  }, [applyTheme])

  /* --------------------------------------------------------------- groups */

  const addGroup = useCallback(
    (trackId?: string) => {
      const id = uid('grp')
      commit((p) => ({
        ...p,
        groups: [...p.groups, { id, name: `Grupo ${p.groups.length + 1}`, collapsed: false, mute: false, solo: false }],
        tracks: trackId ? p.tracks.map((t) => (t.id === trackId ? { ...t, group: id } : t)) : p.tracks,
      }))
    },
    [commit],
  )

  const groupPatch = useCallback(
    (id: string, patch: Partial<Project['groups'][number]>) => {
      commit((p) => ({
        ...p,
        groups: p.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
      }))
    },
    [commit],
  )

  const assignToGroup = useCallback(
    (groupId: string, trackId: string) => {
      commit((p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, group: groupId } : t)),
      }))
    },
    [commit],
  )

  /* -------------------------------------------------------------- markers */

  const addMarkerAt = useCallback(
    (time: number, name?: string) => {
      const at = time
      commit((p) => ({
        ...p,
        markers: [
          ...p.markers,
          { id: uid('mk'), time: at, name: name ?? `Marcador ${p.markers.length + 1}` },
        ].sort((a, b) => a.time - b.time),
      }))
      say('Marcador criado.')
    },
    [commit, say],
  )

  const addMarker = useCallback(
    (time?: number) => {
      const at = time && time > 0 ? time : engine.getPosition()
      commit((p) => ({
        ...p,
        markers: [
          ...p.markers,
          { id: uid('mk'), time: at, name: `Marcador ${p.markers.length + 1}` },
        ].sort((a, b) => a.time - b.time),
      }))
      say('Marcador criado no playhead. Duplo clique renomeia.')
    },
    [commit, engine, say],
  )

  const renameMarker = useCallback(
    (id: string, name: string) => {
      commit((p) => ({
        ...p,
        markers: p.markers.map((m) => (m.id === id ? { ...m, name } : m)),
      }))
    },
    [commit],
  )

  const deleteMarker = useCallback(
    (id: string) => {
      commit((p) => ({ ...p, markers: p.markers.filter((m) => m.id !== id) }))
    },
    [commit],
  )

  /* ---------------------------------------------------------------- comp */

  const promoteComp = useCallback(() => {
    if (!selectedClip) {
      say('Selecione o take que você quer promover.', true)
      return
    }
    const p0 = projectRef.current
    const track = p0.tracks.find((t) => t.clips.some((c) => c.id === selectedClip))
    if (!track) return
    const range = p0.punch.enabled && p0.punch.out > p0.punch.in
      ? { from: p0.punch.in, to: p0.punch.out }
      : p0.loop.enabled && p0.loop.end > p0.loop.start
        ? { from: p0.loop.start, to: p0.loop.end }
        : null
    if (!range) {
      say('Marque a janela de punch (ou ligue o loop) para dizer o trecho.', true)
      return
    }
    const existing = (track.comp ?? []).find(
      (r) => r.clipId === selectedClip && Math.abs(r.from - range.from) < 1e-3 && Math.abs(r.to - range.to) < 1e-3,
    )
    commit((p) => ({
      ...p,
      tracks: p.tracks.map((t) => {
        if (t.id !== track.id) return t
        const others = (t.comp ?? []).filter(
          (r) => r.to <= range.from + 1e-6 || r.from >= range.to - 1e-6,
        )
        if (existing) return { ...t, comp: others }
        return {
          ...t,
          comp: [...others, { id: uid('comp'), from: range.from, to: range.to, clipId: selectedClip }],
        }
      }),
    }))
    say(
      existing
        ? 'Comp removido nesse trecho.'
        : `Take promovido em ${range.from.toFixed(2)}–${range.to.toFixed(2)} s, com crossfade.`,
    )
  }, [commit, say, selectedClip])

  /* ------------------------------------------------------------ tempo map */

  /**
   * The BPM field follows the playhead: it rewrites the marker in force there,
   * or the session tempo when no marker has started yet. Editing the session
   * while the field showed a marker's tempo was the bug that made the tempo
   * feel impossible to change.
   */
  const setBpmEverywhere = useCallback(
    (bpm: number) => {
      const at = engine.getPosition()
      commit((p) => {
        const point = tempoPointAt(p, at)
        if (!point) return { ...p, bpm }
        return {
          ...p,
          tempoMap: p.tempoMap.map((t) => (t.id === point.id ? { ...t, bpm } : t)),
        }
      })
      say(`Andamento ${bpm} BPM`)
    },
    [commit, engine, say],
  )

  const editTempo = useCallback(
    (patch: Partial<TempoPoint> & { id?: string }, mode: 'add' | 'update' | 'remove') => {
      commit((p) => {
        if (mode === 'add') {
          const time = patch.time ?? engine.getPosition()
          const existing = p.tempoMap.find((t) => Math.abs(t.time - time) < 0.02)
          const point: TempoPoint = {
            id: existing?.id ?? uid('tp'),
            time,
            bpm: patch.bpm ?? p.bpm,
            beatsPerBar: patch.beatsPerBar ?? p.beatsPerBar,
          }
          return {
            ...p,
            tempoMap: [...p.tempoMap.filter((t) => t.id !== point.id), point].sort((a, b) => a.time - b.time),
          }
        }
        if (mode === 'remove') {
          return { ...p, tempoMap: p.tempoMap.filter((t) => t.id !== patch.id) }
        }
        return {
          ...p,
          tempoMap: p.tempoMap
            .map((t) => (t.id === patch.id ? { ...t, ...patch } : t))
            .sort((a, b) => a.time - b.time),
        }
      })
      if (mode === 'add') {
        say(`Andamento ${patch.bpm ?? projectRef.current.bpm} BPM marcado em ${(patch.time ?? engine.getPosition()).toFixed(2)} s`)
      }
    },
    [commit, engine, say],
  )

  const setSigEverywhere = useCallback(
    (beatsPerBar: number) => {
      const at = engine.getPosition()
      commit((p) => {
        const hit = p.tempoMap.find((t) => Math.abs(t.time - at) < 0.35)
        if (!hit) return { ...p, beatsPerBar }
        return {
          ...p,
          tempoMap: p.tempoMap.map((t) => (t.id === hit.id ? { ...t, beatsPerBar } : t)),
        }
      })
      say(`Compasso ${beatsPerBar}/4`)
    },
    [commit, engine, say],
  )

  /**
   * Listen to the song itself: onset autocorrelation on the drum stem (or the
   * clearest track) gives the beat length, and a comb over the onset envelope
   * gives where the first beat lands. Both go into the project in one undo step.
   */
  const detectTempo = useCallback(async () => {
    if (detecting) return
    const candidates: Array<{ name: string; buffer: AudioBuffer; drum: boolean }> = []
    const seen = new Set<string>()
    for (const track of projectRef.current.tracks) {
      const clip = track.clips.find((c) => c.kind !== 'midi' && c.bufferId)
      if (!clip || seen.has(clip.bufferId)) continue
      const buffer = engine.getBuffer(clip.bufferId)
      if (!buffer) continue
      seen.add(clip.bufferId)
      candidates.push({
        name: track.name,
        buffer,
        drum: /bumbo|kick|caixa|snare|bateria|drum|perc|hat/i.test(track.name),
      })
    }
    if (!candidates.length) {
      say('Importe um áudio antes de sincronizar.', true)
      return
    }
    // drums have the cleanest transients; try them before melodic stems
    candidates.sort((a, b) => Number(b.drum) - Number(a.drum))

    setDetecting(true)
    try {
      let best: (BeatGuess & { name: string }) | null = null
      for (const candidate of candidates) {
        // let the button repaint between stems
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
        const guess = detectTempoFromBuffer(candidate.buffer)
        if (!best || guess.confidence > best.confidence) best = { ...guess, name: candidate.name }
        // a trustworthy reading is enough; otherwise listen to the next stem
        if (tempoIsTrustworthy(guess)) break
      }
      if (!best || !tempoIsTrustworthy(best)) {
        const seen =
          best && best.confidence > 0
            ? ` (${Math.round(best.confidence * 100)}% de confiança em ${best.name})`
            : ''
        say(
          `Andamento não aplicado${seen}: preciso de pelo menos 80% de confiança. Ajuste o BPM na mão.`,
          true,
        )
        return
      }

      const bpm = Math.round(best.bpm * 10) / 10
      const first = best.firstBeat < 0.05 ? 0 : Math.round(best.firstBeat * 1000) / 1000
      commit((p) => {
        // a marker already sitting at zero follows the new tempo
        let tempoMap = p.tempoMap.map((t) => (Math.abs(t.time) < 0.06 ? { ...t, bpm } : t))
        if (first > 0) {
          const existing = tempoMap.find((t) => Math.abs(t.time - first) < 0.06)
          const point: TempoPoint = {
            id: existing?.id ?? uid('tp'),
            time: first,
            bpm,
            beatsPerBar: p.beatsPerBar,
          }
          tempoMap = [...tempoMap.filter((t) => t.id !== point.id), point].sort((a, b) => a.time - b.time)
        }
        return { ...p, bpm, tempoMap }
      })
      say(
        `Andamento detectado: ${bpm} BPM · ${Math.round(best.confidence * 100)}% de confiança (${best.name})`,
      )
    } catch (err) {
      say(`Falha ao detectar andamento: ${(err as Error).message}`, true)
    } finally {
      setDetecting(false)
    }
  }, [commit, detecting, engine, say])

  /**
   * The first time the metronome is switched on in an untouched session, listen
   * to the song before clicking. A tempo the user already set is never touched.
   */
  const toggleMetro = useCallback(() => {
    const next = !metro
    if (next && !autoTempoTried.current) {
      autoTempoTried.current = true
      const p = projectRef.current
      const hasAudio = p.tracks.some((t) => t.clips.some((c) => c.kind !== 'midi' && c.bufferId))
      // a session still on the default tempo (even with the automatic marker at
      // zero) has nothing worth preserving: the song decides
      const untouched =
        Math.abs(p.bpm - 128) < 0.01 &&
        p.tempoMap.every((t) => Math.abs(t.time) < 0.06 && Math.abs(t.bpm - 128) < 0.01)
      if (hasAudio && untouched) void detectTempo()
    }
    setMetro(next)
  }, [detectTempo, metro])

  /* ----------------------------------------------------------------- midi */

  const midiClip = useMemo(() => {
    if (!midiFor) return null
    const track = project.tracks.find((t) => t.id === midiFor.trackId)
    const clip = track?.clips.find((c) => c.id === midiFor.clipId)
    return track && clip ? { track, clip } : null
  }, [midiFor, project.tracks])

  const addMidiClip = useCallback(() => {
    const p0 = projectRef.current
    const track =
      p0.tracks.find((t) => t.clips.some((c) => c.id === selectedClip)) ??
      p0.tracks[p0.tracks.length - 1]
    if (!track) {
      say('Crie um canal primeiro (T).', true)
      return
    }
    const at = p0.loop.enabled && p0.loop.end > p0.loop.start ? p0.loop.start : engine.getPosition()
    const bar = snapStepAt(p0, at, 'bar') || 2
    const duration = Math.max(bar, Math.round((bar * 4) * 1000) / 1000)
    const clip: Clip = {
      id: uid('clip'),
      kind: 'midi',
      bufferId: '',
      name: 'MIDI',
      start: Math.round(at * 1000) / 1000,
      offset: 0,
      duration,
      take: track.clips.filter((c) => c.kind === 'midi').length + 1,
      notes: [],
    }
    commit((p) => ({
      ...p,
      tracks: p.tracks.map((t) =>
        t.id !== track.id
          ? t
          : {
              ...t,
              instrument: t.instrument ?? DEFAULT_INSTRUMENT,
              clips: [...t.clips, clip],
            },
      ),
    }))
    setSelectedClip(clip.id)
    setMidiFor({ trackId: track.id, clipId: clip.id })
    say(`Clipe MIDI de ${(duration / bar).toFixed(0)} compassos em ${at.toFixed(2)} s — clique para escrever.`)
  }, [commit, engine, say, selectedClip])

  const openMidi = useCallback((trackId: string, clipId: string) => {
    setSelectedClip(clipId)
    setMidiFor({ trackId, clipId })
  }, [])

  /* ------------------------------------------------------ MIDI input */

  const onMidiMessage = useCallback(
    (e: { data: Uint8Array | null; timeStamp: number }) => {
      const rec = midiTake.current
      const data = e.data
      if (!rec || !data || data.length < 2) return
      const cmd = data[0] & 0xf0
      if (cmd !== 0x90 && cmd !== 0x80) return
      const pitch = data[1]
      const velocity = data[2] ?? 0
      // web MIDI timestamps share the performance.now() clock; map back to the
      // audio clock and then to the timeline
      const ctxAt = engine.ctx.currentTime + (e.timeStamp - performance.now()) / 1000
      const at = engine.positionAt(ctxAt)
      if (cmd === 0x90 && velocity > 0) rec.noteOn(pitch, velocity / 127, at)
      else rec.noteOff(pitch, at)
    },
    [engine],
  )

  const connectMidi = useCallback(async () => {
    const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<MidiAccessLike> }
    if (!nav.requestMIDIAccess) {
      setMidiIn((s) => ({ ...s, supported: false, error: 'Web MIDI indisponível neste sistema' }))
      say('Web MIDI indisponível neste sistema.', true)
      return
    }
    try {
      const access = await nav.requestMIDIAccess()
      midiAccess.current = access as unknown as MidiAccessLike
      const names: string[] = []
      for (const input of access.inputs.values()) {
        input.onmidimessage = onMidiMessage
        names.push(input.name || 'entrada MIDI')
      }
      access.onstatechange = () => {
        const list = [...access.inputs.values()]
        for (const input of list) input.onmidimessage = onMidiMessage
        setMidiIn((s) => ({ ...s, devices: list.map((i) => i.name || 'entrada MIDI') }))
      }
      setMidiIn({ on: true, supported: true, devices: names })
      say(
        names.length
          ? `MIDI conectado: ${names.join(', ')}`
          : 'MIDI pronto — conecte um controlador e ele aparece aqui.',
      )
    } catch (err) {
      setMidiIn((s) => ({ ...s, error: (err as Error).message }))
      say(`Não consegui abrir o MIDI: ${(err as Error).message}`, true)
    }
  }, [onMidiMessage, say])

  /** Feed the recorder from a synthetic event, the same path a device takes. */
  const injectMidi = useCallback(
    (data: number[], atTimeline?: number) => {
      const rec = midiTake.current
      if (!rec) return false
      const at = atTimeline ?? engine.getPosition()
      const cmd = data[0] & 0xf0
      const pitch = data[1]
      const velocity = data[2] ?? 0
      if (cmd === 0x90 && velocity > 0) rec.noteOn(pitch, velocity / 127, at)
      else rec.noteOff(pitch, at)
      return true
    },
    [engine],
  )

  useEffect(() => {
    if (midiRecording && !playing && !engine.playing) stopMidiRecord()
    // stopMidiRecord is stable enough: it reads the take from the ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiRecording, playing])

  const startMidiRecord = useCallback(async () => {
    const target = midiClip
    if (!target) {
      say('Abra um clipe MIDI (N) antes de gravar.', true)
      return
    }
    if (!target.track.armed) {
      say('Arme o canal (●) para gravar MIDI.', true)
      return
    }
    midiTake.current = new MidiRecorder()
    if (!engine.playing) await engine.play(engine.getPosition())
    setPlaying(true)
    setMidiRecording(true)
    say('Gravando MIDI — toque e pare para fixar as notas.')
  }, [engine, midiClip, say])

  const stopMidiRecord = useCallback(() => {
    const rec = midiTake.current
    if (!rec) return
    midiTake.current = null
    setMidiRecording(false)
    const captured = rec.finish(engine.getPosition())
    const target = midiFor
    if (!target) {
      say('O clipe alvo fechou durante a gravação.', true)
      return
    }
    if (!captured.length) {
      say('Nenhuma nota capturada.', true)
      return
    }
    const p0 = projectRef.current
    const track = p0.tracks.find((t) => t.id === target.trackId)
    const clip = track?.clips.find((c) => c.id === target.clipId)
    if (!track || !clip) return
    const step = snapStepAt(p0, clip.start, snap === 'off' ? 'beat' : snap)
    let notes: MidiNote[] = captured.map((n: CapturedNote) => ({
      id: uid('note'),
      pitch: n.pitch,
      start: Math.max(0, Math.round((n.start - clip.start) * 1000) / 1000),
      duration: Math.max(0.02, Math.round(n.duration * 1000) / 1000),
      velocity: Math.round(n.velocity * 1000) / 1000,
    }))
    if (midiQuantize && step > 0) notes = quantizeNotes(notes, step)
    const lastEnd = notes.reduce((m, n) => Math.max(m, n.start + n.duration), 0)
    commit((p) => ({
      ...p,
      tracks: p.tracks.map((t) =>
        t.id !== track.id
          ? t
          : {
              ...t,
              clips: t.clips.map((c) =>
                c.id !== clip.id
                  ? c
                  : {
                      ...c,
                      notes: [...(c.notes ?? []), ...notes],
                      duration: Math.max(c.duration, Math.ceil(lastEnd * 1000) / 1000),
                    },
              ),
            },
      ),
    }))
    say(
      `${notes.length} nota${notes.length === 1 ? '' : 's'} gravada${notes.length === 1 ? '' : 's'}` +
        `${midiQuantize ? ` (quantizadas em ${step.toFixed(3)} s)` : ''}.`,
    )
  }, [commit, engine, midiFor, midiQuantize, say, snap])

  const editMidiNotes = useCallback(
    (trackId: string, clipId: string, fn: (notes: MidiNote[]) => MidiNote[]) => {
      commit((p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                clips: t.clips.map((c) =>
                  c.id === clipId ? { ...c, notes: fn(c.notes ?? []) } : c,
                ),
              },
        ),
      }))
    },
    [commit],
  )

  const editMidiCC = useCallback(
    (trackId: string, clipId: string, fn: (lanes: CCLane[]) => CCLane[]) => {
      commit((p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                clips: t.clips.map((c) => (c.id === clipId ? { ...c, cc: fn(c.cc ?? []) } : c)),
              },
        ),
      }))
    },
    [commit],
  )

  const setInstrument = useCallback(
    (trackId: string, patch: Partial<Instrument>) => {
      commit((p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id !== trackId
            ? t
            : { ...t, instrument: { ...(t.instrument ?? DEFAULT_INSTRUMENT), ...patch } },
        ),
      }))
    },
    [commit],
  )

  const quantizeMidi = useCallback(
    (ends: boolean) => {
      if (!midiFor) return
      const p0 = projectRef.current
      const track = p0.tracks.find((t) => t.id === midiFor.trackId)
      const clip = track?.clips.find((c) => c.id === midiFor.clipId)
      if (!track || !clip) return
      const step = snapStepAt(p0, clip.start, snap === 'off' ? 'beat' : snap)
      if (!(step > 0)) return
      const notes = clip.notes ?? []
      if (!notes.length) {
        say('Não há notas para quantizar.', true)
        return
      }
      const next = quantizeNotes(notes, step, { ends })
      const changed = next.filter((n, i) => n.start !== notes[i].start || n.duration !== notes[i].duration)
      editMidiNotes(track.id, clip.id, () => next)
      say(
        changed.length
          ? `${changed.length} nota${changed.length === 1 ? '' : 's'} encaixada${changed.length === 1 ? '' : 's'} em ${step.toFixed(3)} s${ends ? ' (início e fim)' : ''}.`
          : 'Tudo já estava na grade.',
      )
    },
    [editMidiNotes, midiFor, say, snap],
  )

  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as Record<string, unknown>).__export = {
      mix: (path: string, format: WavFormat, dither: WavDither, extra?: { container?: 'wav' | 'flac'; range?: { from: number; to: number } }) =>
        exportMix(path, { format, dither, ...(extra ?? {}) }),
      stems: (dir: string, format: WavFormat, dither: WavDither) => exportStems(dir, { format, dither }),
      measure: (buffer: AudioBuffer) => measureBuffer(buffer),
      /** render any project object straight to a WAV on disk (verification) */
      renderToFile: async (
        p: Project,
        path: string,
        o: {
          duration: number
          tail?: number
          format?: WavFormat
          dither?: WavDither
          range?: { from: number; to: number }
        } = { duration: 2 },
      ) => {
        const buffers = new Map<string, AudioBuffer>()
        for (const t of p.tracks) {
          for (const c of t.clips) {
            const b = engine.getBuffer(c.bufferId)
            if (b) buffers.set(c.bufferId, b)
          }
        }
        const rendered = await renderProject({
          project: p,
          buffers,
          sampleRate: engine.ctx.sampleRate,
          duration: o.duration,
          tail: o.tail ?? 0,
          range: o.range,
          scope: { type: 'mix' },
        })
        const channels: Float32Array[] = []
        for (let c = 0; c < rendered.numberOfChannels; c++) channels.push(rendered.getChannelData(c))
        const report = analyzeLoudness(channels, rendered.sampleRate)
        const bytes = encodeWav(rendered, { format: o.format ?? '32f', dither: o.dither ?? 'none' })
        await window.linha?.audio.export({ bytes, name: 'render', path })
        return {
          seconds: rendered.duration,
          peak: measureBuffer(rendered).peak,
          frames: rendered.length,
          lufs: report.integrated,
          lra: report.lra,
          truePeak: report.truePeak,
        }
      },

      /** render any project object and report level windows, for verification */
      render: async (
        p: Project,
        o: { duration: number; tail?: number; segments?: Array<[number, number]> },
      ) => {
        const buffers = new Map<string, AudioBuffer>()
        for (const t of p.tracks) {
          for (const c of t.clips) {
            const b = engine.getBuffer(c.bufferId)
            if (b) buffers.set(c.bufferId, b)
          }
        }
        const rendered = await renderProject({
          project: p,
          buffers,
          sampleRate: engine.ctx.sampleRate,
          duration: o.duration,
          tail: o.tail ?? 0.05,
        })
        return {
          seconds: rendered.duration,
          peak: measureBuffer(rendered).peak,
          segments: (o.segments ?? []).map(([a, b]) => ({
            from: a,
            to: b,
            db: measureRange(rendered, a, b),
          })),
        }
      },
    }
  }, [exportMix, exportStems])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    // separate global: the main probe object is rebuilt on every project change
    ;(window as unknown as Record<string, unknown>).__midi = {
      add: addMidiClip,
      open: openMidi,
      quantize: quantizeMidi,
      notes: () => {
        const t = projectRef.current.tracks.find((x) => x.id === midiFor?.trackId)
        return t?.clips.find((c) => c.id === midiFor?.clipId)?.notes ?? []
      },
      scheduled: (since = 0) => engine.debugMidi(since),
      clearLog: () => engine.clearMidiLog(),
      setNotes: (notes: MidiNote[]) => {
        if (!midiFor) return false
        editMidiNotes(midiFor.trackId, midiFor.clipId, () => notes)
        return true
      },
      setCC: (lanes: CCLane[]) => {
        if (!midiFor) return false
        editMidiCC(midiFor.trackId, midiFor.clipId, () => lanes)
        return true
      },
      cc: () => {
        const t = projectRef.current.tracks.find((x) => x.id === midiFor?.trackId)
        return t?.clips.find((c) => c.id === midiFor?.clipId)?.cc ?? []
      },
    }
  }, [addMidiClip, editMidiCC, editMidiNotes, engine, midiFor, openMidi, quantizeMidi])

  /* ---------------------------------------------------------------- punch */

  const patchPunch = useCallback(
    (patch: Partial<Project['punch']>) => {
      commit((p) => ({ ...p, punch: { ...p.punch, ...patch } }))
    },
    [commit],
  )

  const setPunchIn = useCallback(() => {
    const at = engine.getPosition()
    commit((p) => ({
      ...p,
      punch: { ...p.punch, in: at, out: Math.max(p.punch.out, at + 0.5) },
    }))
    say(`Punch in em ${at.toFixed(2)} s`)
  }, [commit, engine, say])

  const setPunchOut = useCallback(() => {
    const at = engine.getPosition()
    commit((p) => ({
      ...p,
      punch: { ...p.punch, out: at, in: Math.min(p.punch.in, at - 0.5) },
    }))
    say(`Punch out em ${at.toFixed(2)} s`)
  }, [commit, engine, say])

  /* ----------------------------------------------------------- automation */

  const editEnvelope = useCallback(
    (trackId: string, param: 'volume' | 'pan', fn: (points: AutomationPoint[]) => AutomationPoint[]) => {
      commit((p) => ({
        ...p,
        tracks: p.tracks.map((t) => {
          if (t.id !== trackId) return t
          const automation = [...(t.automation ?? [])]
          const index = automation.findIndex((e) => e.param === param)
          const points = fn(index >= 0 ? automation[index].points : [])
          const sorted = [...points].sort((a, b) => a.time - b.time)
          if (index >= 0) automation[index] = { param, points: sorted }
          else automation.push({ param, points: sorted })
          return { ...t, automation }
        }),
      }))
    },
    [commit],
  )

  const addAutoPoint = useCallback(
    (trackId: string, time: number, value: number) => {
      editEnvelope(trackId, autoParam, (points) => [
        ...points,
        { id: uid('pt'), time, value, curve: 'linear' as const },
      ])
    },
    [autoParam, editEnvelope],
  )

  const moveAutoPoint = useCallback(
    (trackId: string, pointId: string, time: number, value: number) => {
      editEnvelope(trackId, autoParam, (points) =>
        points.map((p) => (p.id === pointId ? { ...p, time, value } : p)),
      )
    },
    [autoParam, editEnvelope],
  )

  const removeAutoPoint = useCallback(
    (trackId: string, pointId: string) => {
      editEnvelope(trackId, autoParam, (points) => points.filter((p) => p.id !== pointId))
    },
    [autoParam, editEnvelope],
  )

  /* ---------------------------------------------------------------- sends */

  const updateSends = useCallback(
    (trackId: string, fn: (sends: Send[]) => Send[]) => {
      commit((p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id === trackId ? { ...t, sends: fn(t.sends ?? []) } : t,
        ),
      }))
    },
    [commit],
  )

  const addSend = useCallback(
    (trackId: string, to: string) => {
      if (to === trackId) return
      updateSends(trackId, (sends) =>
        sends.some((s) => s.to === to)
          ? sends
          : [...sends, { id: uid('send'), to, gain: 1, preFader: false }],
      )
    },
    [updateSends],
  )

  const sendPanelTrack = project.tracks.find((t) => t.id === sendsFor)

  const patchCompressor = useCallback(
    (trackId: string, patch: Partial<Compressor>) => {
      commit((p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                compressor: { ...DEFAULT_COMPRESSOR, ...(t.compressor ?? {}), ...patch },
              },
        ),
      }))
    },
    [commit],
  )

  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as Record<string, unknown>).__health = {
      report: () => healthMonitor.current.report(performance.now()),
      reset: () => healthMonitor.current.reset(),
      playing: () => engine.playing,
    }
  }, [engine])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    /** synthetic projects to measure graph build, start latency and render speed */
    ;(window as unknown as Record<string, unknown>).__perf = {
      build: (count = 200, perTrack = 2, seconds = 4) => {
        const ctx = engine.ctx
        if (!engine.hasBuffer('perf')) {
          const buf = ctx.createBuffer(2, Math.round(ctx.sampleRate * seconds), ctx.sampleRate)
          for (let c = 0; c < 2; c++) {
            const data = buf.getChannelData(c)
            let seed = 12345 + c
            for (let i = 0; i < data.length; i++) {
              seed = (seed * 1664525 + 1013904223) % 4294967296
              data[i] = (seed / 2147483648 - 1) * 0.05
            }
          }
          engine.putBuffer('perf', buf)
        }
        const tracks: Track[] = []
        for (let t = 0; t < count; t++) {
          const clips: Clip[] = []
          for (let c = 0; c < perTrack; c++) {
            clips.push({
              id: `perf-clip-${t}-${c}`,
              bufferId: 'perf',
              name: `clip ${c + 1}`,
              start: c * seconds,
              offset: 0,
              duration: seconds,
              take: 1,
            })
          }
          tracks.push({
            id: `perf-track-${t}`,
            name: `Canal ${t + 1}`,
            color: t % 6,
            volume: 0.4 / Math.sqrt(count),
            pan: 0,
            mute: false,
            solo: false,
            armed: false,
            kind: 'instrument',
            source: 'sintético',
            clips,
          })
        }
        return tracks
      },
      sync: (tracks: Track[]) => {
        const started = performance.now()
        engine.sync({ tracks, loop: { enabled: false, start: 0, end: 8 }, bpm: 128, beatsPerBar: 4, tempoMap: [] })
        return Math.round((performance.now() - started) * 100) / 100
      },
      play: async (at = 0) => {
        const started = performance.now()
        await engine.play(at)
        setPlaying(true)
        return {
          ms: Math.round((performance.now() - started) * 100) / 100,
          lead: Math.round((engine.debugTransport().startCtxTime - engine.ctx.currentTime) * 1000) / 1000,
          playing: engine.playing,
        }
      },
      stop: () => {
        engine.stop()
        setPlaying(false)
      },
      position: () => engine.getPosition(),
      render: async (tracks: Track[], seconds = 4) => {
        const buffers = new Map<string, AudioBuffer>()
        const shared = engine.getBuffer('perf')
        if (shared) buffers.set('perf', shared)
        const started = performance.now()
        const out = await renderProject({
          project: {
            name: 'perf',
            bpm: 128,
            beatsPerBar: 4,
            tracks,
            groups: [],
            markers: [],
            tempoMap: [],
            loop: { enabled: false, start: 0, end: 8 },
            punch: { enabled: false, in: 0, out: 4 },
            duration: seconds,
          },
          buffers,
          sampleRate: engine.ctx.sampleRate,
          duration: seconds,
          range: { from: 0, to: seconds },
          tail: 0,
        })
        const ms = performance.now() - started
        return {
          ms: Math.round(ms * 10) / 10,
          seconds: out.duration,
          speed: Math.round((out.duration / (ms / 1000)) * 10) / 10,
          peak: Math.round(measureBuffer(out).peak * 10000) / 10000,
        }
      },
      info: () => ({
        state: engine.ctx.state,
        sampleRate: engine.ctx.sampleRate,
        baseLatency: engine.ctx.baseLatency,
        outputLatency: engine.ctx.outputLatency,
        state2: engine.playing,
      }),
    }
  }, [engine])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as Record<string, unknown>).__midiInput = {
      connect: () => connectMidi(),
      inject: (data: number[], at?: number) => injectMidi(data, at),
      start: () => startMidiRecord(),
      stop: () => stopMidiRecord(),
      recording: () => midiRecording,
      active: () => midiTake.current?.active ?? 0,
      info: () => midiInRef.current,
      setQuantize: (v: boolean) => setMidiQuantize(v),
    }
  }, [connectMidi, injectMidi, midiIn, midiRecording, startMidiRecord, stopMidiRecord])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as Record<string, unknown>).__comp = {
      set: (trackId: string, patch: Partial<Compressor>) => patchCompressor(trackId, patch),
      state: (trackId: string) =>
        projectRef.current.tracks.find((t) => t.id === trackId)?.compressor ?? null,
      meter: (trackId: string) => engine.trackCompression(trackId),
      setVolume: (trackId: string, volume: number) =>
        commit((p) => ({
          ...p,
          tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, volume } : t)),
        })),
    }
  }, [commit, engine, patchCompressor])

  /* -------------------------------------------------------------- scripts */

  const refreshScripts = useCallback(async () => {
    if (!window.linha) return
    const list = await window.linha.scripts.list()
    setScripts(list)
    if (!list.length) await window.linha.scripts.writeSample().then(refreshScripts)
  }, [])

  const runScript = useCallback(
    async (name: string) => {
      if (!window.linha) return
      const code = await window.linha.scripts.read(name)
      const log: string[] = []
      const api = {
        log: (...args: unknown[]) => {
          log.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
          setScriptLog([...log])
        },
        tracks: () =>
          projectRef.current.tracks.map((t) => ({
            id: t.id,
            name: t.name,
            volume: t.volume,
            pan: t.pan,
            mute: t.mute,
            solo: t.solo,
            group: t.group ?? null,
            clips: t.clips.length,
          })),
        groups: () => projectRef.current.groups,
        markers: () => projectRef.current.markers,
        setGain: (id: string, v: number) =>
          commit((p) => ({
            ...p,
            tracks: p.tracks.map((t) => (t.id === id ? { ...t, volume: Math.max(0, Math.min(1.2, v)) } : t)),
          })),
        setPan: (id: string, v: number) =>
          commit((p) => ({
            ...p,
            tracks: p.tracks.map((t) => (t.id === id ? { ...t, pan: Math.max(-1, Math.min(1, v)) } : t)),
          })),
        setMute: (id: string, v: boolean) =>
          commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, mute: !!v } : t)) })),
        setSolo: (id: string, v: boolean) =>
          commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, solo: !!v } : t)) })),
        rename: (id: string, name2: string) =>
          commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, name: name2 } : t)) })),
        addMarker: (name2: string) => addMarkerAt(engine.getPosition(), name2),
        setBpm: (v: number) => commit((p) => ({ ...p, bpm: Math.max(30, Math.min(300, v)) })),
        position: () => engine.getPosition(),
        seek: (t: number) => engine.setPosition(t),
      }
      try {
        // eslint-disable-next-line no-new-func
        const fn = new Function('linha', `"use strict";\n${code}`)
        await fn(api)
        if (!log.length) log.push('script executado sem saída')
        setScriptLog(log)
        say(`Script ${name} rodou.`)
      } catch (err) {
        setScriptLog([...log, `erro: ${(err as Error).message}`])
        say(`Script falhou: ${(err as Error).message}`, true)
      }
    },
    [addMarker, commit, engine, say],
  )

  useEffect(() => {
    void refreshScripts()
  }, [refreshScripts])

  /* --------------------------------------------------------------- editing */

  const updateTrack = useCallback((id: string, patch: Partial<Track>) => {
    commit((p) => ({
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
    commit((p) => ({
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
    commit((p) => ({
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

  /** Split the selected clip at the playhead — the only honest way to isolate a solo. */
  /**
   * Apply a per-clip pitch shift and/or time stretch. Everything is derived
   * from the clip's base buffer, so repeated moves never compound artifacts and
   * the original audio stays available.
   */
  const applyTransform = useCallback(
    async (opts: { semitones?: number; stretch?: number; reset?: boolean }) => {
      if (!window.linha) {
        say('Transformar clipe acontece no app instalado.', true)
        return
      }
      if (!selectedClip) {
        say('Selecione um clipe primeiro.', true)
        return
      }
      const hit = findClip(projectRef.current.tracks, selectedClip)
      if (!hit) return
      const clip = hit.clip
      if (clip.kind === 'midi') {
        say('Clipe MIDI não tem áudio para esticar.', true)
        return
      }
      if (busy.current) return
      const currentPitch = clip.pitch ?? 0
      const currentStretch = clip.stretch ?? 1
      const pitch = opts.reset ? 0 : clampPitch(currentPitch + (opts.semitones ?? 0))
      const stretch = opts.reset ? 1 : clampStretch(currentStretch * (opts.stretch ?? 1))
      const baseId = clip.baseBufferId ?? clip.bufferId
      const base = engine.getBuffer(baseId)
      if (!base) {
        say('O áudio base deste clipe não está na memória.', true)
        return
      }
      busy.current = true
      try {
        const { offset: nextOffset, duration: nextDuration } = relengthClip(clip, stretch)
        let bufferId = baseId
        if (pitch !== 0 || stretch !== 1) {
          const key = `${baseId}@${pitch}@${stretch}`
          const hitId = transformCache.current.get(key)
          if (hitId && engine.hasBuffer(hitId)) {
            bufferId = hitId
          } else {
            const res = await window.linha.audio.transform({
              data: encodeWav(base),
              semitones: pitch,
              stretch,
            })
            if (!res.ok) {
              say(res.error, true)
              return
            }
            const bytes = res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.byteLength)
            const buf = await engine.decode(bytes as ArrayBuffer)
            const newId = uid('buf')
            engine.putBuffer(newId, buf)
            putPeaks(newId, computePeaks(buf))
            transformCache.current.set(key, newId)
            bufferId = newId
            if (!res.cached) {
              say(
                `Clipe transformado · ${pitch >= 0 ? '+' : ''}${pitch} st · ${stretch.toFixed(2)}× · ${res.engine}`,
              )
            }
          }
        }
        commit((p) => ({
          ...p,
          tracks: p.tracks.map((t) =>
            t.id !== hit.track.id
              ? t
              : {
                  ...t,
                  clips: t.clips.map((c) =>
                    c.id !== clip.id
                      ? c
                      : {
                          ...c,
                          bufferId,
                          baseBufferId: baseId,
                          pitch,
                          stretch,
                          offset: nextOffset,
                          duration: nextDuration,
                        },
                  ),
                },
          ),
        }))
        const fresh = findClip(projectRef.current.tracks, clip.id)?.clip
        say(
          pitch === 0 && stretch === 1
            ? 'Clipe de volta ao original.'
            : `Clipe: ${pitch >= 0 ? '+' : ''}${pitch} st · ${stretch.toFixed(2)}× · ${fmtShort(fresh?.duration ?? clip.duration)}`,
        )
      } catch (err) {
        say(`Não consegui transformar: ${(err as Error).message}`, true)
      } finally {
        busy.current = false
      }
    },
    [commit, engine, say, selectedClip],
  )

  const transformClip = useCallback(
    (opts: { semitones?: number; stretch?: number; reset?: boolean }) => {
      const run = transformQueue.current.then(() => applyTransform(opts))
      transformQueue.current = run.then(
        () => undefined,
        () => undefined,
      )
      return run
    },
    [applyTransform],
  )


  const splitAtPlayhead = useCallback(() => {
    if (!selectedClip) {
      say('Selecione um clipe primeiro.', true)
      return
    }
    const at = engine.getPosition()
    const track = projectRef.current.tracks.find((t) => t.clips.some((c) => c.id === selectedClip))
    const clip = track?.clips.find((c) => c.id === selectedClip)
    if (!track || !clip) return
    const cut = at - clip.start
    if (cut <= 0.04 || cut >= clip.duration - 0.04) {
      say('O playhead precisa estar dentro do clipe selecionado.', true)
      return
    }
    commit((p) => ({
      ...p,
      tracks: p.tracks.map((t) => {
        if (t.id !== track.id) return t
        const index = t.clips.findIndex((c) => c.id === selectedClip)
        const c = t.clips[index]
        const left = { ...c, duration: cut }
        const right = {
          ...c,
          id: uid('clip'),
          start: c.start + cut,
          offset: c.offset + cut,
          duration: c.duration - cut,
        }
        const clips = [...t.clips]
        clips.splice(index, 1, left, right)
        return { ...t, clips }
      }),
    }))
    say('Clipe dividido. Delete o lado que não serve ou use Ctrl+Z.')
  }, [commit, engine, say, selectedClip])

  const duplicateTrack = useCallback(() => {
    let sourceId = ''
    for (const t of project.tracks) {
      if (t.clips.some((c) => c.id === selectedClip)) sourceId = t.id
    }
    const track = project.tracks.find((t) => t.id === sourceId) ?? project.tracks[0]
    if (!track) {
      say('Nenhum canal para duplicar.', true)
      return
    }
    const copy: Track = {
      ...track,
      id: uid('trk'),
      name: `${track.name} 2`,
      clips: track.clips.map((c) => ({ ...c, id: uid('clip') })),
      source: 'duplicado',
    }
    commit((p) => {
      const at = p.tracks.findIndex((t) => t.id === track.id)
      const tracks = [...p.tracks]
      tracks.splice(at + 1, 0, copy)
      return { ...p, tracks }
    })
    setSelectedClip(copy.clips[0]?.id ?? null)
    say(`${track.name} duplicado. Divida com S nos pontos do solo.`)
  }, [project.tracks, say, selectedClip])

  const selectedIds = useMemo(
    () => (selectedClip ? [selectedClip, ...extraSelected.filter((id) => id !== selectedClip)] : []),
    [extraSelected, selectedClip],
  )

  const selectClip = useCallback(
    (id: string | null, additive = false) => {
      if (id && additive) {
        // ctrl+click toggles, and the clip that was primary joins the set
        setExtraSelected((prev) => {
          const set = new Set(prev)
          if (set.has(id)) {
            set.delete(id)
          } else {
            set.add(id)
            if (selectedClip && selectedClip !== id) set.add(selectedClip)
          }
          return [...set]
        })
        setSelectedClip(id)
        return
      }
      setSelectedClip(id)
      setExtraSelected([])
    },
    [selectedClip],
  )

  const deleteTrack = useCallback(
    (trackId: string) => {
      const track = projectRef.current.tracks.find((t) => t.id === trackId)
      if (!track) return
      if (recJob.current) {
        void recJob.current.capture.cancel()
        recJob.current = null
        setRecordingTrack(null)
      }
      commit((p) => {
        const tracks = p.tracks.filter((t) => t.id !== trackId)
        // a group with no children disappears with them
        const used = new Set(tracks.map((t) => t.group).filter(Boolean) as string[])
        return { ...p, tracks, groups: p.groups.filter((g) => used.has(g.id)) }
      })
      setSelectedClip((id) => (id && track.clips.some((c) => c.id === id) ? null : id))
      setExtraSelected((ids) => ids.filter((id) => !track.clips.some((c) => c.id === id)))
      say(`Canal removido: ${track.name}. Ctrl+Z desfaz.`)
    },
    [commit, say],
  )

  const deleteSelected = useCallback(() => {
    if (!selectedIds.length) return
    commit((p) => ({
      ...p,
      tracks: p.tracks.map((t) => ({
        ...t,
        clips: t.clips.filter((c) => !selectedIds.includes(c.id)),
      })),
    }))
    setSelectedClip(null)
    setExtraSelected([])
  }, [commit, selectedIds])

  const retrackClip = useCallback(
    (clipId: string, toTrackId: string) => {
      commit((p) => {
        const from = p.tracks.find((t) => t.clips.some((c) => c.id === clipId))
        const clip = from?.clips.find((c) => c.id === clipId)
        if (!from || !clip || from.id === toTrackId) return p
        return {
          ...p,
          tracks: p.tracks.map((t) => {
            if (t.id === from.id) return { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
            if (t.id === toTrackId) return { ...t, clips: [...t.clips, clip] }
            return t
          }),
        }
      })
      say('Clipe movido de canal.')
    },
    [commit, say],
  )

  /* -------------------------------------------------------------- keyboard */

  const runAction = useCallback(
    (action: string) => {
      switch (action) {
        case 'play':
          void togglePlay()
          break
        case 'record':
          void toggleRecord()
          break
        case 'loop':
          commit((p) => ({ ...p, loop: { ...p.loop, enabled: !p.loop.enabled } }))
          break
        case 'metronome':
          toggleMetro()
          break
        case 'newTrack':
          addTrack()
          break
        case 'split':
          splitAtPlayhead()
          break
        case 'duplicate':
          duplicateTrack()
          break
        case 'marker':
          addMarker()
          break
        case 'punch':
          patchPunch({ enabled: !projectRef.current.punch.enabled })
          break
        case 'punchIn':
          setPunchIn()
          break
        case 'punchOut':
          setPunchOut()
          break
        case 'comp':
          promoteComp()
          break
        case 'tempo':
          editTempo({ bpm: projectRef.current.bpm }, 'add')
          break
        case 'midi':
          addMidiClip()
          break
        case 'close':
          setMidiFor(null)
          setHelpOpen(false)
          setScriptsOpen(false)
          break
        case 'save':
          void saveSession(false)
          break
        case 'open':
          void openSession()
          break
        case 'undo':
          undo()
          break
        case 'redo':
          redo()
          break
        case 'remove':
          deleteSelected()
          break
        case 'zoomIn':
          setPps((v) => clamp(v * 1.25, 8, 180))
          break
        case 'zoomOut':
          setPps((v) => clamp(v / 1.25, 8, 180))
          break
        case 'goStart':
          stopAll()
          break
        default:
          break
      }
    },
    [
      addMarker,
      addTrack,
      commit,
      deleteSelected,
      addMidiClip,
      duplicateTrack,
      editTempo,
      engine,
      openSession,
      patchPunch,
      promoteComp,
      redo,
      saveSession,
      setPunchIn,
      setPunchOut,
      splitAtPlayhead,
      stopAll,
      toggleMetro,
      togglePlay,
      toggleRecord,
      undo,
    ],
  )

  useEffect(() => {
    const bindings = new Map<string, string>()
    for (const [action, raw] of Object.entries(keymap)) {
      bindings.set(normalizeBinding(raw), action)
    }

    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (/input|textarea|select/i.test(el.tagName) || el.isContentEditable)) return
      const action = bindings.get(keyId(e))
      if (!action) return
      e.preventDefault()
      runAction(action)
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keymap, runAction])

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
      commit((p) => ({ ...p, loop: { ...p.loop, ...patch } }))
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
            onChange={(e) => commit((p) => ({ ...p, name: e.target.value }))}
            aria-label="Nome da sessão"
            spellCheck={false}
          />
          <span className="meta">
            {dirty && <span className="dotdirty" aria-label="alterações não salvas" />}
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
            onClick={() => {
              setScriptsOpen((v) => !v)
              void refreshScripts()
            }}
            title="Scripts do usuário"
            aria-expanded={scriptsOpen}
          >
            Scripts
          </button>
          <button
            className="btn ghost"
            onClick={() => setHelpOpen((v) => !v)}
            title="Atalhos de teclado"
            aria-label="Atalhos de teclado"
            aria-expanded={helpOpen}
          >
            Atalhos
          </button>
          <span className="asep" aria-hidden="true" />
          <button className="btn ghost" onClick={() => void openSession()} title="Abrir sessão .linha (Ctrl+O)">
            Abrir
          </button>
          <button
            className="btn ghost"
            onClick={() => void saveSession(false)}
            disabled={saving}
            title="Salvar sessão (Ctrl+S, Shift+Ctrl+S salva como)"
          >
            {saving ? 'salvando…' : 'Salvar'}
          </button>
          <button className="btn ghost" onClick={openFiles} title="Importar áudio para a sessão">
            Importar
          </button>
          <div className="exportwrap">
            <button
              className="btn ghost"
              onClick={() => setExportOpen((v) => !v)}
              aria-expanded={exportOpen}
              title="Exportar: formato, dither e lote por canal"
            >
              Exportar
            </button>
            {exportOpen && (
              <div className="exportmenu" role="dialog" aria-label="Exportar">
                <label>
                  <span className="caps">formato</span>
                  <select value={wavFormat} onChange={(e) => setWavFormat(e.target.value as WavFormat)}>
                    <option value="16">16 bits PCM</option>
                    <option value="24">24 bits PCM</option>
                    <option value="32f" disabled={container === 'flac'}>
                      32 bits float{container === 'flac' ? ' (só WAV)' : ''}
                    </option>
                  </select>
                </label>
                <label>
                  <span className="caps">arquivo</span>
                  <select value={container} onChange={(e) => setContainer(e.target.value as ExportContainer)}>
                    <option value="wav">WAV</option>
                    <option value="flac" disabled={!encoders.flac}>
                      FLAC (lossless){encoders.flac ? '' : ' — sem encoder'}
                    </option>
                    <option value="mp3" disabled={!encoders.mp3}>
                      MP3 320k{encoders.mp3 ? '' : ' — sem encoder'}
                    </option>
                    <option value="ogg" disabled={!encoders.ogg}>
                      OGG Vorbis{encoders.ogg ? '' : ' — sem encoder'}
                    </option>
                  </select>
                </label>
                <label>
                  <span className="caps">trecho</span>
                  <select
                    value={exportRange}
                    onChange={(e) => setExportRange(e.target.value as 'all' | 'loop' | 'punch')}
                  >
                    <option value="all">música inteira</option>
                    <option value="loop">só o loop</option>
                    <option value="punch">só o punch</option>
                  </select>
                </label>
                <label>
                  <span className="caps">loudness</span>
                  <select value={lufsTarget} onChange={(e) => setLufsTarget(e.target.value as 'off' | '-14' | '-16' | '-23')}>
                    <option value="off">sem normalizar</option>
                    <option value="-14">-14 LUFS (streaming)</option>
                    <option value="-16">-16 LUFS (podcast)</option>
                    <option value="-23">-23 LUFS (EBU R128)</option>
                  </select>
                </label>
                <label>
                  <span className="caps">dither</span>
                  <select
                    value={wavDither}
                    onChange={(e) => setWavDither(e.target.value as WavDither)}
                    disabled={wavFormat === '32f'}
                  >
                    <option value="tpdf">TPDF (1 LSB)</option>
                    <option value="shaped">TPDF + noise shaping</option>
                    <option value="none">nenhum</option>
                  </select>
                </label>
                <div className="expacts">
                  <button
                    className="btn"
                    onClick={() => {
                      setExportOpen(false)
                      void exportMix()
                    }}
                  >
                    Mixagem
                  </button>
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setExportOpen(false)
                      void exportStems()
                    }}
                  >
                    Todos os canais
                  </button>
                </div>
                <span className="exphint">
                  render offline · {wavFormat === '32f' ? 'float não precisa de dither' : wavDither === 'tpdf' ? 'TPDF de 1 LSB' : 'sem dither'}
                </span>
              </div>
            )}
          </div>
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
          onDeleteTrack={deleteTrack}
          onTrackSends={setSendsFor}
          onTrackComp={setSendsFor}
          autoTrack={autoTrack}
          autoParam={autoParam}
          onAutoClose={() => setAutoTrack(null)}
          onAutoParam={setAutoParam}
          onAutoAdd={addAutoPoint}
          onAutoMove={moveAutoPoint}
          onAutoRemove={removeAutoPoint}
          onAutomationToggle={(id) => setAutoTrack((prev) => (prev === id ? null : id))}
          onPunch={patchPunch}
          onTempo={editTempo}
          onComp={promoteComp}
          onOpenMidi={openMidi}
          onFadeClip={(trackId, clipId, patch) =>
            commit((p) => ({
              ...p,
              tracks: p.tracks.map((t) =>
                t.id !== trackId
                  ? t
                  : { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)) },
              ),
            }))
          }
          onAddMidi={addMidiClip}
          onPitch={(n) => void transformClip({ semitones: n })}
          onStretch={(f) => void transformClip({ stretch: f })}
          onTransformReset={() => void transformClip({ reset: true })}
          onPunchToggle={() => patchPunch({ enabled: !project.punch.enabled })}
          onMoveClip={moveClip}
          onSelectClip={selectClip}
          onRetrackClip={retrackClip}
          selectedIds={selectedIds}
          onLoop={loopPatch}
          onAddTrack={addTrack}
          onAddGroup={() => addGroup(project.tracks.find((t) => t.clips.some((c) => c.id === selectedClip))?.id)}
          snap={snap}
          onSnap={setSnap}
          onMarkerAdd={addMarker}
          onMarkerRename={renameMarker}
          onMarkerDelete={deleteMarker}
          onGroupToggle={(id) => {
            const g = project.groups.find((x) => x.id === id)
            if (g) groupPatch(id, { collapsed: !g.collapsed })
          }}
          onGroupMute={(id, v) => groupPatch(id, { mute: v })}
          onGroupSolo={(id, v) => groupPatch(id, { solo: v })}
          onGroupAssign={assignToGroup}
          devices={devices}
          onTrimClip={(trackId, clipId, patch) =>
            commit((p) => ({
              ...p,
              tracks: p.tracks.map((t) =>
                t.id !== trackId
                  ? t
                  : { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)) },
              ),
            }))
          }
          onSplit={splitAtPlayhead}
          onDuplicate={duplicateTrack}
          onUndo={undo}
          onRedo={redo}
          canUndo={canUndo}
          canRedo={canRedo}
          empty={
            project.tracks.length === 0 ? (
              <div className="empty">
                {recoverable && (
                  <div className="recover">
                    <div>
                      <span className="caps">sessão não salva</span>
                      <b>{recoverable.name}</b>
                      <em>
                        {recoverable.tracks} canais · {new Date(recoverable.savedAt).toLocaleString('pt-BR')}
                      </em>
                    </div>
                    <div className="recbtns">
                      <button
                        className="btn primary"
                        onClick={() => void recoverSession()}
                        disabled={recovering}
                      >
                        {recovering ? 'recuperando…' : 'Recuperar'}
                      </button>
                      <button className="btn ghost" onClick={() => void discardRecovery()}>
                        Descartar
                      </button>
                    </div>
                  </div>
                )}
                <div className="empty-body">
                  <div className="empty-copy">
                    <h2>Uma música entra. Seis linhas saem. Você toca por cima.</h2>
                    <p>
                      Abra um arquivo e o Demucs separa em vocal, bateria, baixo, outros, piano e
                      guitarra. Ou traga os stems que você já tem — o transporte, o loop e a gravação são
                      os mesmos.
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

                  {/* the first-run schematic: one file, one split, six channels */}
                  <figure className="signal" aria-hidden="true">
                    <svg viewBox="0 0 360 198" role="presentation">
                      <text className="sk" x="0" y="9">
                        1 arquivo
                      </text>
                      <text className="sk" x="360" y="9" textAnchor="end">
                        6 canais
                      </text>

                      <circle className="sjack src" cx="7" cy="34" r="4.5" />
                      <text className="sn" x="22" y="30">
                        mixagem
                      </text>
                      <path className="sline" d="M11.5 34 H 118" />
                      <path className="sline" d="M118 34 V 182" />

                      {[
                        ['Vocal', 'var(--c1)', 62],
                        ['Bateria', 'var(--c2)', 86],
                        ['Baixo', 'var(--c3)', 110],
                        ['Outros', 'var(--c4)', 134],
                        ['Piano', 'var(--c5)', 158],
                        ['Guitarra', 'var(--c6)', 182],
                      ].map(([name, color, y], i) => (
                        <g key={name as string}>
                          <path className="sbranch" d={`M118 ${y} H 146`} style={{ stroke: color as string }} />
                          <circle
                            className="sjack"
                            cx="151"
                            cy={y as number}
                            r="4"
                            style={{ stroke: color as string }}
                          />
                          <text className="sn" x="162" y={(y as number) + 3.5}>
                            {name}
                          </text>
                          <text className="sk num" x="360" y={(y as number) + 3.5} textAnchor="end">
                            {String(i + 1).padStart(2, '0')}
                          </text>
                        </g>
                      ))}
                    </svg>
                  </figure>
                </div>
              </div>
            ) : null
          }
        />
        {dragOver && <div className="dropzone">solte para importar</div>}
      </div>

      {midiClip && (
        <PianoRoll
          clip={midiClip.clip}
          trackName={midiClip.track.name}
          instrument={midiClip.track.instrument ?? DEFAULT_INSTRUMENT}
          project={project}
          pps={pps}
          snap={snap}
          onNotes={(fn) => editMidiNotes(midiClip.track.id, midiClip.clip.id, fn)}
          onCC={(fn) => editMidiCC(midiClip.track.id, midiClip.clip.id, fn)}
          onInstrument={(patch) => setInstrument(midiClip.track.id, patch)}
          onQuantize={quantizeMidi}
          onClose={() => setMidiFor(null)}
          midi={midiIn}
          recording={midiRecording}
          quantizeLive={midiQuantize}
          onConnectMidi={() => void connectMidi()}
          onToggleRecord={() => (midiRecording ? stopMidiRecord() : void startMidiRecord())}
          onQuantizeLive={setMidiQuantize}
        />
      )}

      <Transport
        posRef={posRef}
        barRef={barRef}
        engine={engine}
        playing={playing}
        recording={recordingTrack !== null}
        canRecord={project.tracks.some((t) => t.armed)}
        bpm={bpmHere}
        beatsPerBar={project.beatsPerBar}
        loopOn={project.loop.enabled}
        metroOn={metro}
        detecting={detecting}
        onDetectTempo={() => void detectTempo()}
        zoom={pps}
        device={device}
        devices={devices}
        deviceId={deviceId}
        onDevice={setDeviceId}
        sampleRate={sampleRate}
        health={health}
        latencyMs={(engine.ctx.baseLatency || 0) * 1000}
        inputOffset={inputOffset}
        calibrating={calibrating}
        onCalibrate={() => void calibrate()}
        onOffset={(ms) => {
          setInputOffset(ms)
          localStorage.setItem('linha:inputOffset', String(ms))
        }}
        onPlay={() => void togglePlay()}
        onStop={stopAll}
        onRecord={() => void toggleRecord()}
        onBpm={(v) => setBpmEverywhere(v)}
        onSig={(v) => setSigEverywhere(v)}
        onLoop={() => commit((p) => ({ ...p, loop: { ...p.loop, enabled: !p.loop.enabled } }))}
        onMetro={toggleMetro}
        onZoom={(v) => setPps(v)}
        speed={speed}
        stretching={stretching}
        onSpeed={(v) => void applySpeed(v)}
        armed={project.tracks.some((t) => t.armed)}
        monitoring={monitoring}
        onMonitor={setMonitoring}
      />

      <SeparatorSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        engines={engines}
        enginesChecked={enginesChecked}
        availableModels={availableModels}
        source={source}
        onPickSource={pickSource}
        recipe={recipe}
        onRecipe={setRecipe}
        model={model}
        onModel={setModel}
        running={running}
        stage={sepStage}
        progress={progress}
        error={sepError}
        stems={stems}
        onRun={() => void runSeparation()}
        onCancel={() => {
          void window.linha?.sep.cancel()
          setRunning(false)
        }}
        onAddStems={() => void addStems()}
        adding={adding}
        onImportStems={() => void importStems()}
        tracks={project.tracks}
        onReSeparate={(trackId, modelId) => void reSeparate(trackId, modelId)}
        cacheMb={cacheMb}
        installing={installing}
        installLog={installLog}
        onInstall={async (target) => {
          if (!window.linha) return
          setInstalling(true)
          setInstallLog('iniciando pip…')
          const res = await window.linha.sep.install(target)
          setInstalling(false)
          setInstallLog(res.ok ? 'instalado. Verificando…' : `falhou: ${res.error ?? ''}`)
          if (res.ok) {
            const again = await window.linha.sep.check()
            setEngines(again)
            void window.linha.sep.cacheSize().then((b) => setCacheMb(b / 1048576))
            say('Motor instalado. Já pode separar.')
          } else {
            say('A instalação falhou. Veja o log na folha.', true)
          }
        }}
        onClearCache={() => {
          void window.linha?.sep.clearCache().then(() => {
            setCacheMb(0)
            say('Cache de separação limpo.')
          })
        }}
      />

      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aiff"
        multiple
        className="sr"
        onChange={onFileInput}
      />

      {sendPanelTrack && (
        <>
          <div className="help-backdrop" onPointerDown={() => setSendsFor(null)} />
          <div className="help sends" role="dialog" aria-label="Envios e dinâmica">
            <div className="helpbar">
              <h4>envios e dinâmica · {sendPanelTrack.name}</h4>
              <button className="helpclose" onClick={() => setSendsFor(null)} aria-label="Fechar envios">
                ×
              </button>
            </div>
            <p className="scriptnote">
              O sinal desta faixa é copiado para o fader da faixa escolhida. Pós-fader segue o
              volume e o mudo; pré-fader não.
            </p>
            <div className="sendlist">
              {(sendPanelTrack.sends ?? []).length === 0 && (
                <span className="scriptnone">nenhum envio</span>
              )}
              {(sendPanelTrack.sends ?? []).map((sn) => {
                const dest = project.tracks.find((t) => t.id === sn.to)
                return (
                  <div className="sendrow" key={sn.id}>
                    <span className="sdest">→ {dest?.name ?? '?'}</span>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.01}
                      value={sn.gain}
                      onChange={(e) =>
                        updateSends(sendPanelTrack.id, (list) =>
                          list.map((x) => (x.id === sn.id ? { ...x, gain: Number(e.target.value) } : x)),
                        )
                      }
                      aria-label={`Ganho do envio para ${dest?.name ?? ''}`}
                    />
                    <span className="db">{fmtDb(sn.gain)}</span>
                    <button
                      className={`pretog${sn.preFader ? ' on' : ''}`}
                      onClick={() =>
                        updateSends(sendPanelTrack.id, (list) =>
                          list.map((x) => (x.id === sn.id ? { ...x, preFader: !x.preFader } : x)),
                        )
                      }
                      title="Alternar pré/pós-fader"
                    >
                      {sn.preFader ? 'pré' : 'pós'}
                    </button>
                    {dest && layoutOf(dest.channels) > 2 && (
                      <select
                        className="pairsel"
                        value={sn.toPair ?? 0}
                        onChange={(e) =>
                          updateSends(sendPanelTrack.id, (list) =>
                            list.map((x) => (x.id === sn.id ? { ...x, toPair: Number(e.target.value) } : x)),
                          )
                        }
                        title="Qual par do destino recebe o envio"
                        aria-label="Par de destino do envio"
                      >
                        {Array.from({ length: pairCount(layoutOf(dest.channels)) }, (_, p) => (
                          <option key={p} value={p}>
                            {p === 0 ? 'frente' : p === 1 ? 'trás' : `par ${p + 1}`}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      className="pcdel"
                      style={{ opacity: 1 }}
                      onClick={() =>
                        updateSends(sendPanelTrack.id, (list) => list.filter((x) => x.id !== sn.id))
                      }
                      aria-label="Remover envio"
                    >
                      ×
                    </button>
                  </div>
                )
              })}
            </div>
            <select
              className="sendadd"
              value=""
              onChange={(e) => {
                if (e.target.value) addSend(sendPanelTrack.id, e.target.value)
                e.target.value = ''
              }}
              aria-label="Adicionar envio"
            >
              <option value="">+ enviar para…</option>
              {project.tracks
                .filter((t) => t.id !== sendPanelTrack.id)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>

            {(() => {
              const comp = sendPanelTrack.compressor ?? DEFAULT_COMPRESSOR
              const live = engine.trackCompression(sendPanelTrack.id)
              return (
                <div className="compblock">
                  <div className="comphead">
                    <span className="caps">compressor</span>
                    <button
                      className={`pretog${comp.enabled ? ' on' : ''}`}
                      onClick={() => patchCompressor(sendPanelTrack.id, { enabled: !comp.enabled })}
                      aria-pressed={comp.enabled}
                    >
                      {comp.enabled ? 'ligado' : 'desligado'}
                    </button>
                    <span className="comprd" title="Redução de ganho no último bloco">
                      {comp.enabled ? `${(live?.reductionDb ?? 0).toFixed(1)} dB` : '—'}
                    </span>
                  </div>
                  <label className="comprow">
                    <span className="caps">detector</span>
                    <select
                      value={comp.from ?? ''}
                      onChange={(e) =>
                        patchCompressor(sendPanelTrack.id, {
                          from: e.target.value || null,
                          enabled: comp.enabled || !!e.target.value,
                        })
                      }
                      aria-label="Fonte do detector do compressor"
                    >
                      <option value="">o próprio canal</option>
                      {project.tracks
                        .filter((t) => t.id !== sendPanelTrack.id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            sidechain de {t.name}
                          </option>
                        ))}
                    </select>
                    <button
                      className={`pretog${comp.preFader ? ' on' : ''}`}
                      onClick={() => patchCompressor(sendPanelTrack.id, { preFader: !comp.preFader })}
                      title="Ponto de escuta do detector: antes ou depois do fader da fonte"
                      disabled={!comp.from}
                    >
                      {comp.preFader ? 'pré' : 'pós'}
                    </button>
                  </label>
                  <label className="comprow">
                    <span className="caps">limiar</span>
                    <input
                      type="range"
                      min={-60}
                      max={0}
                      step={0.5}
                      value={comp.threshold}
                      onChange={(e) => patchCompressor(sendPanelTrack.id, { threshold: Number(e.target.value) })}
                      aria-label="Limiar do compressor em dB"
                    />
                    <span className="db">{comp.threshold.toFixed(1)} dB</span>
                  </label>
                  <label className="comprow">
                    <span className="caps">razão</span>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      step={0.1}
                      value={comp.ratio}
                      onChange={(e) => patchCompressor(sendPanelTrack.id, { ratio: Number(e.target.value) })}
                      aria-label="Razão do compressor"
                    />
                    <span className="db">{comp.ratio.toFixed(1)}:1</span>
                  </label>
                  <label className="comprow">
                    <span className="caps">ataque</span>
                    <input
                      type="range"
                      min={1}
                      max={200}
                      step={1}
                      value={Math.round(comp.attack * 1000)}
                      onChange={(e) => patchCompressor(sendPanelTrack.id, { attack: Number(e.target.value) / 1000 })}
                      aria-label="Ataque em milissegundos"
                    />
                    <span className="db">{Math.round(comp.attack * 1000)} ms</span>
                  </label>
                  <label className="comprow">
                    <span className="caps">solta</span>
                    <input
                      type="range"
                      min={20}
                      max={1000}
                      step={10}
                      value={Math.round(comp.release * 1000)}
                      onChange={(e) => patchCompressor(sendPanelTrack.id, { release: Number(e.target.value) / 1000 })}
                      aria-label="Release em milissegundos"
                    />
                    <span className="db">{Math.round(comp.release * 1000)} ms</span>
                  </label>
                  <label className="comprow">
                    <span className="caps">saída</span>
                    <input
                      type="range"
                      min={-12}
                      max={24}
                      step={0.5}
                      value={comp.makeup}
                      onChange={(e) => patchCompressor(sendPanelTrack.id, { makeup: Number(e.target.value) })}
                      aria-label="Ganho de compensação em dB"
                    />
                    <span className="db">{comp.makeup > 0 ? '+' : ''}{comp.makeup.toFixed(1)} dB</span>
                  </label>
                  <span className="compnote">
                    {comp.from
                      ? 'O sinal do detector só abre o compressor: ele não vai para a saída.'
                      : 'Sem fonte externa, o compressor escuta o próprio canal.'}
                  </span>
                </div>
              )
            })()}

            {(() => {
              const channels = layoutOf(sendPanelTrack.channels)
              const clip = selectedClip
                ? sendPanelTrack.clips.find((c) => c.id === selectedClip)
                : undefined
              return (
                <div className="compblock">
                  <div className="comphead">
                    <span className="caps">multicanal</span>
                    <span className="comprd">{layoutName(channels)}</span>
                  </div>
                  <label className="comprow">
                    <span className="caps">canais</span>
                    <select
                      value={channels}
                      onChange={(e) => updateTrack(sendPanelTrack.id, { channels: Number(e.target.value) })}
                      aria-label="Canais desta faixa"
                    >
                      <option value={2}>2 · estéreo</option>
                      <option value={4}>4 · quadrafônico</option>
                      <option value={6}>6 · 5.1</option>
                    </select>
                  </label>
                  {channels >= 4 && (
                    <label className="comprow">
                      <span className="caps">pan trás</span>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.01}
                        value={panForPair(sendPanelTrack.pans, 1, 0)}
                        onChange={(e) =>
                          updateTrack(sendPanelTrack.id, {
                            pans: [panForPair(sendPanelTrack.pans, 0, sendPanelTrack.pan), Number(e.target.value)],
                          })
                        }
                        aria-label="Panorama do par traseiro"
                      />
                      <span className="db">
                        {panForPair(sendPanelTrack.pans, 1, 0) === 0
                          ? 'C'
                          : panForPair(sendPanelTrack.pans, 1, 0) < 0
                            ? `L${Math.round(-panForPair(sendPanelTrack.pans, 1, 0) * 100)}`
                            : `R${Math.round(panForPair(sendPanelTrack.pans, 1, 0) * 100)}`}
                      </span>
                    </label>
                  )}
                  {clip && channels > 2 && clip.kind !== 'midi' && (
                    <label className="comprow">
                      <span className="caps">canal do clipe</span>
                      <select
                        value={clip.channel ?? 0}
                        onChange={(e) =>
                          commit((p) => ({
                            ...p,
                            tracks: p.tracks.map((t) =>
                              t.id !== sendPanelTrack.id
                                ? t
                                : {
                                    ...t,
                                    clips: t.clips.map((c) =>
                                      c.id === clip.id ? { ...c, channel: Number(e.target.value) } : c,
                                    ),
                                  },
                            ),
                          }))
                        }
                        aria-label="Canal de destino do clipe selecionado"
                      >
                        {Array.from({ length: channels }, (_, i) => (
                          <option key={i} value={i}>
                            canal {i + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <span className="compnote">
                    4.0: 1/2 frente e 3/4 trás. 5.1: 1 FL, 2 FR, 3 FC, 4 LFE, 5 Ls, 6 Rs — centro e
                    LFE são canais próprios (o LFE não conta no loudness), surrounds têm pan próprio.
                    O compressor é estéreo, então fica fora de faixas largas.
                  </span>
                </div>
              )
            })()}
          </div>
        </>
      )}

      {scriptsOpen && (
        <>
          <div className="help-backdrop" onPointerDown={() => setScriptsOpen(false)} />
          <div className="help scripts" role="dialog" aria-label="Scripts">
            <div className="helpbar">
              <h4>scripts</h4>
              <button className="helpclose" onClick={() => setScriptsOpen(false)} aria-label="Fechar scripts">
                ×
              </button>
            </div>
            <p className="scriptnote">
              Arquivos <code>.js</code> em <code>~/.config/Linha/scripts</code> com acesso a{' '}
              <code>linha.tracks()</code>, <code>setGain</code>, <code>addMarker</code>.
            </p>
            <div className="scriptlist">
              {scripts.length === 0 && <span className="scriptnone">nenhum script ainda</span>}
              {scripts.map((s) => (
                <div key={s} className="scriptrow">
                  <span>{s}</span>
                  <button className="btn" onClick={() => void runScript(s)}>
                    Rodar
                  </button>
                </div>
              ))}
            </div>
            <div className="scriptbtns">
              <button className="btn ghost" onClick={() => void window.linha?.scripts.openFolder()}>
                Abrir pasta
              </button>
              <button className="btn ghost" onClick={() => void refreshScripts()}>
                Atualizar
              </button>
            </div>
            {scriptLog.length > 0 && (
              <pre className="scriptlog">{scriptLog.join('\n')}</pre>
            )}
          </div>
        </>
      )}

      {helpOpen && (
        <>
          <div className="help-backdrop" onPointerDown={() => setHelpOpen(false)} />
          <div className="help" role="dialog" aria-label="Atalhos de teclado">
            <div className="helpbar">
              <h4>atalhos</h4>
              <button className="helpclose" onClick={() => setHelpOpen(false)} aria-label="Fechar atalhos">
                ×
              </button>
            </div>
            <p className="scriptnote">
              Clique numa tecla e pressione a nova. Duas ações não podem dividir a mesma tecla.
            </p>
            {keymapConflicts(keymap).length > 0 && (
              <p className="keywarn">
                conflito no arquivo: {keymapConflicts(keymap).map((c) => prettyBinding(c.key)).join(', ')}
              </p>
            )}
            <div className="keys">
              {Object.keys(ACTION_LABELS).map((action) => (
                <button
                  key={action}
                  className={`keyrow${capture === action ? ' capturing' : ''}`}
                  onClick={() => {
                    setCapture(action)
                    setCaptureError(null)
                  }}
                  aria-label={`Atalho de ${ACTION_LABELS[action]}`}
                  aria-pressed={capture === action}
                >
                  <span className="keycap">{capture === action ? 'pressione…' : prettyBinding(keymap[action] ?? '')}</span>
                  <span className="keyact">{ACTION_LABELS[action]}</span>
                </button>
              ))}
            </div>
            {captureError && <p className="keyerr">{captureError}</p>}
            <div className="helpfooter">
              <label className="scopetoggle" title={sessionPath ? 'Gravar os atalhos no perfil deste projeto' : 'Salve a sessão para ter um perfil do projeto'}>
                <input
                  type="checkbox"
                  checked={settingsScope === 'project'}
                  disabled={!sessionPath}
                  onChange={async (e) => {
                    const wantProject = e.target.checked
                    if (wantProject && sessionPath) {
                      const res = await window.linha?.settings.saveFor(sessionPath, { keymap })
                      setSettingsScope(res?.ok ? 'project' : 'global')
                      say(res?.ok ? 'Atalhos agora são deste projeto.' : res?.error ?? 'Sem perfil de projeto.', !res?.ok)
                    } else {
                      setSettingsScope('global')
                    }
                  }}
                />
                neste projeto
              </label>
              <button className="btn ghost" onClick={() => void loadSettings()}>
                Recarregar
              </button>
              <button className="btn ghost" onClick={() => void resetKeymap()}>
                Restaurar padrão
              </button>
              <button className="btn ghost" onClick={() => void window.linha?.settings.openFolder()}>
                Pasta de temas e atalhos
              </button>
              <span className="helpver">{settingsAt > 0 ? 'recarregado' : ''}</span>
            </div>
          </div>
        </>
      )}

      <div aria-live="polite" role="status">
        {toast && <div className={`toast${toast.bad ? ' bad' : ''}`}>{toast.msg}</div>}
      </div>
    </div>
  )
}
