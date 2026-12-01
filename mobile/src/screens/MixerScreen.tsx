// Mixer: toca e mistura os seis stems da sessão, e compartilha stem ou mix.
//
// Ao entrar, relê a sessão (`openSession`) para garantir os caminhos canônicos,
// resolve cada stem para um caminho absoluto e entrega tudo ao `StemPlayer`.
// A faixa de canais (nome, M/S, volume, pan e nível) fica à esquerda da
// timeline, que compartilha uma escala de tempo entre as seis lanes. O
// transporte fica fixo no rodapé e o botão Exportar abre a sheet de compartilhar.

import { ArrowLeft } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import ChannelStrip from '../components/ChannelStrip'
import ExportSheet from '../components/ExportSheet'
import Icon from '../components/Icon'
import Timeline from '../components/Timeline'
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
  const [exportOpen, setExportOpen] = useState(false)
  const [sharingMix, setSharingMix] = useState(false)
  const [sharingStem, setSharingStem] = useState<Stem | null>(null)

  const playerRef = useRef<StemPlayer | null>(null)
  /** Botão Exportar; recebe o foco de volta ao fechar a sheet. */
  const exportRef = useRef<HTMLButtonElement | null>(null)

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
    setExportOpen(false)

    void (async () => {
      try {
        const fresh = await openSession(id)
        if (!alive) return
        if (!fresh) {
          throw new Error('Esta sessão não existe mais. Volte para a Home e importe a música de novo.')
        }
        if (fresh.status !== 'done' || !fresh.stems) {
          throw new Error('Os stems ainda não estão prontos. Volte para a separação e aguarde a conclusão.')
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
        setMessage(
          error instanceof Error
            ? error.message
            : 'Não foi possível abrir a sessão. Volte para a Home e tente de novo.',
        )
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
      setMessage('A reprodução não iniciou. Toque em Tocar novamente.')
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

  const openExport = useCallback(() => {
    setShareError(null)
    setExportOpen(true)
  }, [])

  const closeExport = useCallback(() => {
    setExportOpen(false)
    setShareError(null)
    exportRef.current?.focus()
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
          setShareError(shareFailure('O stem não foi compartilhado. Tente novamente.', error))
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
        setShareError(shareFailure('O mix não foi compartilhado. Tente novamente.', error))
      }
    } finally {
      setSharingMix(false)
    }
  }, [session, states])

  const sharingAny = sharingMix || sharingStem !== null

  return (
    <main className="mobile-board mixer-screen">
      <header className="screen-header mixer-header">
        <button
          type="button"
          className="screen-header-back"
          onClick={onBack}
          aria-label="Voltar"
        >
          <Icon icon={ArrowLeft} size={20} />
        </button>

        <h1 className="mixer-title">{session ? session.name : 'Mixer'}</h1>

        {session ? (
          <>
            <span className="mixer-count">6 stems</span>
            <button
              ref={exportRef}
              type="button"
              className="btn mixer-export"
              onClick={openExport}
              disabled={phase !== 'ready' || sharingAny}
            >
              Exportar
            </button>
          </>
        ) : null}
      </header>

      <section className="mixer-body" aria-label="Mixer">
        {session ? (
          <>
            {message ? (
              <p className="home-message" role="alert">
                {message}
              </p>
            ) : null}

            {phase === 'loading' ? (
              <p className="model-message" role="status">
                Carregando os stems…
              </p>
            ) : null}

            {phase === 'ready' ? (
              <>
                <div className="mixer-workspace">
                  <ChannelStrip states={states} levels={levels} onChange={updateStem} />
                  <Timeline
                    durationSec={duration}
                    currentTime={time}
                    states={states}
                    peaks={peaks}
                    onSeek={(seconds) => void seek(seconds)}
                  />
                </div>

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

      {exportOpen ? (
        <ExportSheet
          sharingStem={sharingStem}
          sharingMix={sharingMix}
          error={shareError}
          onShareStem={(stem) => void shareOneStem(stem)}
          onShareMix={() => void shareTheMix()}
          onClose={closeExport}
        />
      ) : null}
    </main>
  )
}
