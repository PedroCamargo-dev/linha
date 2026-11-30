// Casca mobile da Linha APK v1.
// Navegação simples por estado: home | model | diagnostics | about | separation | mixer.
// Model, Separação e Mixer usam telas reais; Diagnostics/About são placeholders
// mínimos (Task 15 substitui).

import { useCallback, useEffect, useRef, useState } from 'react'
import ScreenHeader from './components/ScreenHeader'
import HomeScreen, { MODEL_STATUS_NOT_DOWNLOADED } from './screens/HomeScreen'
import MixerScreen from './screens/MixerScreen'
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
 * Placeholder das telas de Diagnostics/About até a Task 15.
 */
function PlaceholderScreen({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <main className="mobile-board placeholder-screen">
      <ScreenHeader title={title} onBack={onBack} />
      <p className="placeholder-note">Em construção.</p>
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
    return <MixerScreen session={activeSession} onBack={() => setScreen('home')} />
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
    <PlaceholderScreen title={SCREEN_TITLE[screen]} onBack={() => setScreen('home')} />
  )
}
