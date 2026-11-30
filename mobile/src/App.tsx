// Casca mobile da Linha APK v1.
// Navegação simples por estado: home | model | diagnostics | about | separation.
// Model e Separação usam telas reais; Diagnostics/About são placeholders mínimos
// (Task 15 substitui) e o Mixer chega na Task 13.

import { useCallback, useEffect, useRef, useState } from 'react'
import ScreenHeader from './components/ScreenHeader'
import HomeScreen, { MODEL_STATUS_NOT_DOWNLOADED } from './screens/HomeScreen'
import ModelScreen from './screens/ModelScreen'
import SeparationScreen from './screens/SeparationScreen'
import { LinhaSeparator, formatModelStatus } from './lib/native'
import {
  deleteSession,
  listSessions,
  openSession,
  reconcileSession,
  storageBytes,
  type SessionMeta,
} from './lib/sessions'

export type Screen = 'home' | 'model' | 'diagnostics' | 'about' | 'separation' | 'mixer'

const SCREEN_TITLE: Record<Exclude<Screen, 'home' | 'separation' | 'mixer'>, string> = {
  model: 'Modelo',
  diagnostics: 'Diagnóstico',
  about: 'Sobre',
}

/**
 * Placeholder da tela de Mixer até a Task 13.
 *
 * A Task 11 só garante a navegação: uma sessão `done` abre aqui com nome e id.
 * O player de seis stems e o transporte chegam na Task 13.
 */
function MixerPlaceholder({
  session,
  onBack,
}: {
  session: SessionMeta | null
  onBack: () => void
}) {
  return (
    <main className="mobile-board placeholder-screen mixer-screen">
      <ScreenHeader title="Mixer" onBack={onBack} />
      <section className="home-body" aria-label="Mixer">
        {session ? (
          <>
            <p className="separation-name">{session.name}</p>
            <p className="separation-id mono">{session.id}</p>
            <p className="placeholder-note">Player de stems em construção.</p>
          </>
        ) : (
          <p className="placeholder-note">Abra uma sessão pronta para mixar.</p>
        )}
      </section>
    </main>
  )
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('home')
  // Status real do modelo (plugin LinhaSeparator); padrão quando indisponível.
  const [modelStatus, setModelStatus] = useState<string>(MODEL_STATUS_NOT_DOWNLOADED)
  const [modelReady, setModelReady] = useState(false)
  const [sessions, setSessions] = useState<SessionMeta[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [storageTotal, setStorageTotal] = useState<number | null>(null)
  // Sessão aberta (Separação ou Mixer); trocada pelas Tasks 12/13.
  const [activeSession, setActiveSession] = useState<SessionMeta | null>(null)
  // Descarta respostas de refresh antigas quando a Home é recarregada rápido.
  const refreshSeq = useRef(0)

  const refreshModelStatus = useCallback(() => {
    LinhaSeparator.modelStatus()
      .then((info) => {
        setModelStatus(formatModelStatus(info))
        setModelReady(info.present)
      })
      .catch(() => {
        // sem plugin/navegador: mantém o padrão "Modelo ainda não baixado"
      })
  }, [])

  const refreshSessions = useCallback(async () => {
    const seq = ++refreshSeq.current
    setSessionsLoading(true)
    try {
      const list = await listSessions()
      const reconciled = await Promise.all(list.map((meta) => reconcileSession(meta)))
      const sizes = await Promise.all(reconciled.map((meta) => storageBytes(meta)))
      if (seq !== refreshSeq.current) return
      setSessions(reconciled)
      setStorageTotal(sizes.reduce((sum, size) => sum + size, 0))
    } catch {
      if (seq !== refreshSeq.current) return
      setSessions([])
      setStorageTotal(0)
    } finally {
      if (seq === refreshSeq.current) setSessionsLoading(false)
    }
  }, [])

  /** Abre pelo id para reconciliar/persistir antes de escolher a tela. */
  async function openSessionRow(session: SessionMeta) {
    const fresh = await openSession(session.id)
    if (!fresh) {
      await refreshSessions()
      return
    }
    setActiveSession(fresh)
    setScreen(fresh.status === 'done' ? 'mixer' : 'separation')
  }

  /** Apaga a sessão; a Home só fecha a confirmação se isto resolver. */
  async function removeSession(session: SessionMeta) {
    await deleteSession(session.id)
    if (activeSession?.id === session.id) setActiveSession(null)
    await refreshSessions()
  }

  useEffect(() => {
    refreshModelStatus()
  }, [refreshModelStatus])

  useEffect(() => {
    if (screen === 'home') void refreshSessions()
  }, [screen, refreshSessions])

  if (screen === 'separation') {
    return (
      <SeparationScreen
        key={activeSession?.id ?? 'none'}
        session={activeSession}
        onBack={() => setScreen('home')}
        onDone={(session) => {
          setActiveSession(session)
          setScreen('mixer')
        }}
        onDeleted={() => {
          setActiveSession(null)
          setScreen('home')
        }}
      />
    )
  }

  if (screen === 'mixer') {
    return <MixerPlaceholder session={activeSession} onBack={() => setScreen('home')} />
  }

  if (screen === 'model') {
    return (
      <ModelScreen
        onBack={() => setScreen('home')}
        onChanged={() => {
          refreshModelStatus()
        }}
      />
    )
  }

  if (screen === 'home') {
    return (
      <HomeScreen
        onImported={(session) => {
          setActiveSession(session)
          setScreen('separation')
        }}
        onOpenSession={(session) => {
          void openSessionRow(session)
        }}
        onDeleteSession={removeSession}
        onOpenModel={() => setScreen('model')}
        onOpenDiagnostics={() => setScreen('diagnostics')}
        onOpenAbout={() => setScreen('about')}
        sessions={sessions}
        loading={sessionsLoading}
        storageTotal={storageTotal}
        modelStatus={modelStatus}
        modelReady={modelReady}
      />
    )
  }

  return (
    <main className="mobile-board placeholder-screen">
      <ScreenHeader title={SCREEN_TITLE[screen]} onBack={() => setScreen('home')} />
      <p className="placeholder-note">Em construção.</p>
    </main>
  )
}
