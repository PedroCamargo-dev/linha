// Casca mobile da Linha APK v1.
// Navegação simples por estado: home | model | diagnostics | about | separation.
// Model já usa a tela real; Diagnostics/About são placeholders mínimos (Task 15 substitui).
// Separation é um placeholder com nome/id da sessão até a Task 12.

import { useCallback, useEffect, useState } from 'react'
import ScreenHeader from './components/ScreenHeader'
import type { SessionRowProps } from './components/SessionRow'
import HomeScreen, { MODEL_STATUS_NOT_DOWNLOADED } from './screens/HomeScreen'
import ModelScreen from './screens/ModelScreen'
import { LinhaSeparator, formatModelStatus } from './lib/native'
import { listSessions, type SessionMeta } from './lib/sessions'

export type Screen = 'home' | 'model' | 'diagnostics' | 'about' | 'separation'

const SCREEN_TITLE: Record<Exclude<Screen, 'home' | 'separation'>, string> = {
  model: 'Modelo',
  diagnostics: 'Diagnóstico',
  about: 'Sobre',
}

/** Rótulo curto do status da sessão na lista da Home. */
const SESSION_STATUS_LABEL: Record<SessionMeta['status'], string> = {
  imported: 'Importada',
  separating: 'Separando',
  done: 'Pronta',
  error: 'Erro',
}

function toSessionRow(meta: SessionMeta): SessionRowProps {
  return {
    name: meta.name,
    durationSec: meta.durationSec,
    createdAt: meta.createdAt,
    status: SESSION_STATUS_LABEL[meta.status],
  }
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('home')
  // Status real do modelo (plugin LinhaSeparator); padrão quando indisponível.
  const [modelStatus, setModelStatus] = useState<string>(MODEL_STATUS_NOT_DOWNLOADED)
  const [sessions, setSessions] = useState<SessionRowProps[]>([])
  // Sessão recém-importada, mostrada pelo placeholder da Separação (Task 12).
  const [activeSession, setActiveSession] = useState<SessionMeta | null>(null)

  const refreshModelStatus = useCallback(() => {
    LinhaSeparator.modelStatus()
      .then((info) => setModelStatus(formatModelStatus(info)))
      .catch(() => {
        // sem plugin/navegador: mantém o padrão "Modelo ainda não baixado"
      })
  }, [])

  const refreshSessions = useCallback(() => {
    listSessions()
      .then((list) => setSessions(list.map(toSessionRow)))
      .catch(() => setSessions([]))
  }, [])

  useEffect(() => {
    refreshModelStatus()
  }, [refreshModelStatus])

  useEffect(() => {
    if (screen === 'home') refreshSessions()
  }, [screen, refreshSessions])

  if (screen === 'separation') {
    return (
      <main className="mobile-board placeholder-screen separation-screen">
        <ScreenHeader title="Separação" onBack={() => setScreen('home')} />
        <section className="home-body" aria-label="Separação">
          {activeSession ? (
            <>
              <p className="separation-name">{activeSession.name}</p>
              <p className="separation-id mono">{activeSession.id}</p>
            </>
          ) : null}
          <p className="placeholder-note">Em construção.</p>
        </section>
      </main>
    )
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
        onOpenModel={() => setScreen('model')}
        onOpenDiagnostics={() => setScreen('diagnostics')}
        onOpenAbout={() => setScreen('about')}
        sessions={sessions}
        modelStatus={modelStatus}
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
