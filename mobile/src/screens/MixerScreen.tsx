// Mixer: toca os seis stems da sessão em sincronia.
//
// Ao entrar, relê a sessão (`openSession`) para garantir os caminhos canônicos,
// resolve cada stem para um caminho absoluto e entrega tudo ao `StemPlayer`.
// O transporte controla tocar/pausar e o seek; os cards de volume/pan/medidor
// são da Task 14.

import { useCallback, useEffect, useRef, useState } from 'react'
import ScreenHeader from '../components/ScreenHeader'
import TransportBar from '../components/TransportBar'
import { StemPlayer, type StemPaths } from '../lib/player'
import { absolutePath, openSession, type SessionMeta } from '../lib/sessions'
import { STEM_LABEL, STEM_UI_ORDER } from '../lib/stems'

export interface MixerScreenProps {
  /** Sessão aberta; `null` mostra o convite para importar. */
  session: SessionMeta | null
  /** Volta para a Home; o player é descartado. */
  onBack: () => void
}

type Phase = 'empty' | 'loading' | 'ready' | 'error'

export default function MixerScreen({ session, onBack }: MixerScreenProps) {
  const [phase, setPhase] = useState<Phase>(session ? 'loading' : 'empty')
  const [message, setMessage] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)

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
    setPlaying(false)
    setTime(0)
    setDuration(0)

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

        await player.load(paths)
        if (!alive) return

        playerRef.current = player
        unsubscribe = player.onTime((value) => {
          setTime(value)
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

  return (
    <main className="mobile-board mixer-screen">
      <ScreenHeader title="Mixer" onBack={onBack} />
      <section className="home-body mixer-body" aria-label="Mixer">
        {session ? (
          <>
            <div className="separation-heading">
              <p className="separation-name">{session.name}</p>
              <p className="separation-id mono">{session.id}</p>
            </div>

            {phase === 'loading' ? (
              <p className="model-message" role="status">
                Carregando os stems…
              </p>
            ) : null}

            {message ? (
              <p className="home-message" role="alert">
                {message}
              </p>
            ) : null}

            {phase === 'ready' ? (
              <>
                <TransportBar
                  playing={playing}
                  currentTime={time}
                  duration={duration}
                  onPlayPause={() => void toggle()}
                  onSeek={(seconds) => void seek(seconds)}
                />

                <div className="mixer-cards" aria-label="Canais dos stems">
                  {STEM_UI_ORDER.map((stem) => (
                    <div className="mixer-card-placeholder" key={stem}>
                      <span className="mixer-card-name">{STEM_LABEL[stem]}</span>
                      <span className="mixer-card-note">—</span>
                    </div>
                  ))}
                </div>

                <p className="model-note">
                  Volume, pan e medidores de cada stem chegam na próxima etapa.
                </p>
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
