// Mixer: toca e mistura os seis stems da sessão, e compartilha stem ou mix.
//
// Ao entrar, relê a sessão (`openSession`) para garantir os caminhos canônicos,
// resolve cada stem para um caminho absoluto e entrega tudo ao `StemPlayer`.
// A timeline compartilha uma escala de tempo entre as seis lanes; cada lane
// altera volume/pan/mute/solo no player na hora e o inspetor guarda o mesmo
// estado para o `shareMix`. O transporte fica fixo no rodapé.

import { Share2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon'
import ScreenHeader from '../components/ScreenHeader'
import Timeline, { LaneInspector } from '../components/Timeline'
import TransportBar from '../components/TransportBar'
import type { StemState } from '../lib/mix'
import { StemPlayer, type StemPaths } from '../lib/player'
import { isShareCancelled, shareMix, shareStem } from '../lib/share'
import {
  absolutePath,
  emptyPeaks,
  openSession,
  readPeaks,
  type SessionMeta,
  type SessionPeaks,
} from '../lib/sessions'
import { STEM_LABEL, STEM_UI_ORDER, type Stem } from '../lib/stems'

export interface MixerScreenProps {
  /** Sessão aberta; `null` mostra o convite para importar. */
  session: SessionMeta | null
  /** Volta para a Home; o player é descartado. */
  onBack: () => void
}

type Phase = 'empty' | 'loading' | 'ready' | 'error'

type StemStates = Record<Stem, StemState>
type StemLevels = Record<Stem, number>

/** Estado inicial dos seis canais: volume cheio, pan no centro, sem mute/solo. */
function defaultStates(): StemStates {
  const states = {} as StemStates
  for (const stem of STEM_UI_ORDER) {
    states[stem] = { stem, volume: 1, mute: false, solo: false, pan: 0 }
  }
  return states
}

/** Medidores zerados (nenhum stem tocando ainda). */
function silentLevels(): StemLevels {
  const levels = {} as StemLevels
  for (const stem of STEM_UI_ORDER) levels[stem] = 0
  return levels
}

/** Mensagem pt-BR da falha de compartilhamento, com a razão do nativo. */
function shareFailure(fallback: string, error: unknown): string {
  const reason =
    error instanceof Error && error.message
      ? error.message
      : typeof error === 'string'
        ? error
        : ''
  return reason ? `${fallback} (${reason})` : fallback
}

export default function MixerScreen({ session, onBack }: MixerScreenProps) {
  const [phase, setPhase] = useState<Phase>(session ? 'loading' : 'empty')
  const [message, setMessage] = useState<string | null>(null)
  const [shareError, setShareError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [states, setStates] = useState<StemStates>(defaultStates)
  const [levels, setLevels] = useState<StemLevels>(silentLevels)
  const [peaks, setPeaks] = useState<SessionPeaks>(emptyPeaks)
  const [selected, setSelected] = useState<Stem>('vocals')
  const [sharingMix, setSharingMix] = useState(false)
  const [sharingStem, setSharingStem] = useState<Stem | null>(null)

  const playerRef = useRef<StemPlayer | null>(null)

  // Carrega os stems ao montar (e ao trocar de sessão). O `alive` é local ao
  // efeito: uma montagem dupla do StrictMode não deixa o player antigo escapar.
  useEffect(() => {
    const id = session?.id
    if (!id) {
      setPhase('empty')
      return
    }

    let alive = true
    let unsubscribe: (() => void) | null = null
    const player = new StemPlayer()

    setPhase('loading')
    setMessage(null)
    setShareError(null)
    setPlaying(false)
    setTime(0)
    setDuration(0)
    setStates(defaultStates())
    setLevels(silentLevels())
    setPeaks(emptyPeaks())
    setSelected('vocals')

    void (async () => {
      try {
        const fresh = await openSession(id)
        if (!alive) return
        if (!fresh) throw new Error('Esta sessão não existe mais.')
        if (fresh.status !== 'done' || !fresh.stems) {
          throw new Error('A sessão ainda não tem stems separados.')
        }

        const paths: StemPaths = {}
        for (const stem of STEM_UI_ORDER) {
          const relative = fresh.stems[stem]
          if (relative) paths[stem] = await absolutePath(relative)
          if (!alive) return
        }

        const [, loadedPeaks] = await Promise.all([player.load(paths), readPeaks(id)])
        if (!alive) return

        playerRef.current = player
        setPeaks(loadedPeaks)
        unsubscribe = player.onTime((value) => {
          setTime(value)
          const next = {} as StemLevels
          for (const stem of STEM_UI_ORDER) next[stem] = player.level(stem)
          setLevels(next)
          // O fim do material desliga o transporte (o play seguinte recomeça).
          if (player.duration > 0 && value >= player.duration - 0.05) setPlaying(false)
        })
        setDuration(player.duration)
        setPhase('ready')
      } catch (error) {
        if (!alive) return
        player.dispose()
        setMessage(error instanceof Error ? error.message : 'Não foi possível abrir a sessão.')
        setPhase('error')
      }
    })()

    return () => {
      alive = false
      unsubscribe?.()
      player.dispose()
      if (playerRef.current === player) playerRef.current = null
    }
  }, [session?.id])

  const toggle = useCallback(async () => {
    const player = playerRef.current
    if (!player) return
    if (playing) {
      player.pause()
      setPlaying(false)
      setLevels(silentLevels())
      setTime(player.currentTime)
      return
    }
    try {
      await player.play()
      setPlaying(true)
    } catch {
      setMessage('Não foi possível iniciar a reprodução.')
    }
  }, [playing])

  const seek = useCallback(async (seconds: number) => {
    const player = playerRef.current
    if (!player) return
    setTime(seconds)
    await player.seek(seconds)
  }, [])

  /** Muda um canal: estado local (para o shareMix) + player, na hora. */
  const updateStem = useCallback((stem: Stem, patch: Partial<StemState>) => {
    setStates((previous) => ({ ...previous, [stem]: { ...previous[stem], ...patch } }))

    const player = playerRef.current
    if (!player) return
    if (patch.volume !== undefined) player.setVolume(stem, patch.volume)
    if (patch.pan !== undefined) player.setPan(stem, patch.pan)
    if (patch.mute !== undefined) player.setMute(stem, patch.mute)
    if (patch.solo !== undefined) player.setSolo(stem, patch.solo)
  }, [])

  const shareOneStem = useCallback(
    async (stem: Stem) => {
      if (!session) return
      setShareError(null)
      setSharingStem(stem)
      try {
        await shareStem(session.id, stem, `${STEM_LABEL[stem]} — ${session.name}`)
      } catch (error) {
        if (!isShareCancelled(error)) {
          setShareError(shareFailure('Não foi possível compartilhar o stem.', error))
        }
      } finally {
        setSharingStem(null)
      }
    },
    [session],
  )

  const shareTheMix = useCallback(async () => {
    if (!session) return
    setShareError(null)
    setSharingMix(true)
    try {
      const mix = STEM_UI_ORDER.map((stem) => states[stem])
      await shareMix(session.id, mix)
    } catch (error) {
      if (!isShareCancelled(error)) {
        setShareError(shareFailure('Não foi possível compartilhar o mix.', error))
      }
    } finally {
      setSharingMix(false)
    }
  }, [session, states])

  const sharingAny = sharingMix || sharingStem !== null

  return (
    <main className="mobile-board mixer-screen">
      <ScreenHeader title="Mixer" onBack={onBack} />
      <section className="home-body mixer-body" aria-label="Mixer">
        {session ? (
          <>
            <div className="mixer-heading">
              <div className="mixer-heading-text">
                <p className="mixer-song">{session.name}</p>
                <p className="mixer-id mono">{session.id}</p>
              </div>
              <button
                type="button"
                className="btn mixer-share"
                onClick={() => void shareTheMix()}
                disabled={phase !== 'ready' || sharingAny}
              >
                <Icon icon={Share2} />
                {sharingMix ? 'Preparando…' : 'Compartilhar mix'}
              </button>
            </div>

            {message ? (
              <p className="home-message" role="alert">
                {message}
              </p>
            ) : null}

            {shareError ? (
              <p className="home-message" role="alert">
                {shareError}
              </p>
            ) : null}

            {phase === 'loading' ? (
              <p className="model-message" role="status">
                Carregando os stems…
              </p>
            ) : null}

            {phase === 'ready' ? (
              <>
                <Timeline
                  durationSec={duration}
                  currentTime={time}
                  states={states}
                  peaks={peaks}
                  selected={selected}
                  onSelect={setSelected}
                  onChange={updateStem}
                  onSeek={(seconds) => void seek(seconds)}
                />

                <LaneInspector
                  stem={selected}
                  state={states[selected]}
                  level={levels[selected]}
                  sharing={sharingStem === selected}
                  disabled={sharingAny}
                  onChange={(patch) => updateStem(selected, patch)}
                  onShare={() => void shareOneStem(selected)}
                />

                <div className="mixer-transport">
                  <TransportBar
                    playing={playing}
                    currentTime={time}
                    duration={duration}
                    onPlayPause={() => void toggle()}
                    onSeek={(seconds) => void seek(seconds)}
                  />
                </div>
              </>
            ) : null}
          </>
        ) : (
          <p className="placeholder-note">Abra uma sessão pronta para mixar.</p>
        )}
      </section>
    </main>
  )
}
