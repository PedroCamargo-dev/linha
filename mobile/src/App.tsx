// Casca mobile da Linha APK v1.
// Navegação simples por estado: home | model | diagnostics | about | separation.
// Model já usa a tela real; Diagnostics/About são placeholders mínimos (Task 15 substitui).
// Separation é um placeholder com o botão Separar até a Task 12 (tela real).

import { useCallback, useEffect, useRef, useState } from 'react'
import ScreenHeader from './components/ScreenHeader'
import HomeScreen, { MODEL_STATUS_NOT_DOWNLOADED } from './screens/HomeScreen'
import ModelScreen from './screens/ModelScreen'
import { LinhaSeparator, formatModelStatus, onProgress } from './lib/native'
import type { SeparationProgress, SeparationStage } from './lib/native'
import {
  deleteSession,
  listSessions,
  openSession,
  reconcileSession,
  sessionPath,
  storageBytes,
  writeSession,
  type SessionMeta,
} from './lib/sessions'
import { STEM_LABEL, STEM_UI_ORDER, type Stem } from './lib/stems'

export type Screen = 'home' | 'model' | 'diagnostics' | 'about' | 'separation' | 'mixer'

const SCREEN_TITLE: Record<Exclude<Screen, 'home' | 'separation' | 'mixer'>, string> = {
  model: 'Modelo',
  diagnostics: 'Diagnóstico',
  about: 'Sobre',
}

/** Rótulo de cada etapa da separação na UI. */
const SEPARATION_STAGE_LABEL: Record<SeparationStage, string> = {
  decode: 'Decodificando',
  model: 'Carregando modelo',
  separate: 'Separando',
  write: 'Gravando stems',
}

/** Mensagem em pt-BR de uma falha de separação (o nativo manda a razão). */
function separationErrorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const message = (err as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  const text = String(err)
  return text && text !== '[object Object]' ? text : 'Falha na separação.'
}

/**
 * Placeholder da tela de Separação até a Task 12.
 *
 * O botão chama o pipeline real (serviço em primeiro plano), mostra o progresso
 * e a mensagem de erro, e no sucesso lista os seis caminhos relativos. Nada de
 * sucesso simulado: sem `separate` resolvido, não há stems.
 */
function SeparationPlaceholder({
  session,
  onBack,
}: {
  session: SessionMeta | null
  onBack: () => void
}) {
  const [progress, setProgress] = useState<SeparationProgress | null>(null)
  const [stems, setStems] = useState<Record<Stem, string> | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const sessionId = session?.id

  useEffect(() => {
    if (!sessionId) return
    return onProgress((event) => {
      if (event.sessionId === sessionId) setProgress(event)
    })
  }, [sessionId])

  async function start() {
    if (!session || running) return
    setRunning(true)
    setMessage(null)
    setStems(null)
    setProgress(null)

    const runningMeta: SessionMeta = { ...session, status: 'separating', error: undefined }
    try {
      await writeSession(runningMeta)
      const result = await LinhaSeparator.separate({ sessionId: session.id })
      setStems(result.stems)
      await writeSession({
        ...session,
        status: 'done',
        error: undefined,
        elapsedSec: result.elapsedSec,
        stems: result.stems,
        peaks: sessionPath(session.id, 'peaks.json'),
      })
    } catch (err) {
      const text = separationErrorText(err)
      setMessage(text)
      await writeSession({ ...session, status: 'error', error: text }).catch(() => {
        // o session.json pode estar inacessível; a mensagem já está na tela
      })
    } finally {
      setRunning(false)
    }
  }

  return (
    <main className="mobile-board placeholder-screen separation-screen">
      <ScreenHeader title="Separação" onBack={onBack} />
      <section className="home-body" aria-label="Separação">
        {session ? (
          <>
            <p className="separation-name">{session.name}</p>
            <p className="separation-id mono">{session.id}</p>
            <div className="model-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void start()}
                disabled={running}
              >
                {running ? 'Separando…' : 'Separar'}
              </button>
              {running ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void LinhaSeparator.cancelSeparation()}
                >
                  Cancelar
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <p className="placeholder-note">Importe uma música para separar.</p>
        )}

        {running && progress ? (
          <p className="model-message" role="status">
            {SEPARATION_STAGE_LABEL[progress.stage] ?? 'Separando'}
            {progress.chunks > 0 ? ` · trecho ${progress.chunk} de ${progress.chunks}` : ''}
            {` · ${progress.elapsedSec.toFixed(1)} s`}
          </p>
        ) : null}

        {message ? (
          <p className="home-message" role="alert">
            {message}
          </p>
        ) : null}

        {stems ? (
          <>
            <p className="model-message" role="status">
              Separação concluída.
            </p>
            <ul className="session-list" aria-label="Stems gerados">
              {STEM_UI_ORDER.map((stem) => (
                <li className="session-row" key={stem}>
                  <span className="session-main">
                    <span className="session-name">{STEM_LABEL[stem]}</span>
                    <span className="session-meta mono">{stems[stem]}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
    </main>
  )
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
      <SeparationPlaceholder session={activeSession} onBack={() => setScreen('home')} />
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
