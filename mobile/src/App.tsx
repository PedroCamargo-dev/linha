// Casca mobile da Linha APK v1.
// Navegação simples por estado: home | model | diagnostics | about | separation.
// Model já usa a tela real; Diagnostics/About são placeholders mínimos (Task 15 substitui).
// Separation é um placeholder com o botão Separar até a Task 12 (tela real).

import { useCallback, useEffect, useState } from 'react'
import ScreenHeader from './components/ScreenHeader'
import type { SessionRowProps } from './components/SessionRow'
import HomeScreen, { MODEL_STATUS_NOT_DOWNLOADED } from './screens/HomeScreen'
import ModelScreen from './screens/ModelScreen'
import { LinhaSeparator, formatModelStatus, onProgress } from './lib/native'
import type { SeparationProgress, SeparationStage } from './lib/native'
import {
  listSessions,
  reconcileSession,
  sessionPath,
  writeSession,
  type SessionMeta,
} from './lib/sessions'
import { STEM_LABEL, STEM_UI_ORDER, type Stem } from './lib/stems'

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
      .then((list) => Promise.all(list.map((meta) => reconcileSession(meta))))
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
      <SeparationPlaceholder session={activeSession} onBack={() => setScreen('home')} />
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
