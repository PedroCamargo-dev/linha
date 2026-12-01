// Tela Home da Linha APK v1.
// Wordmark LINHA, chip do modelo, total de armazenamento, botão primário
// "Escolher música", lista de sessões (vazia/carregando) com Abrir/Apagar,
// confirmação de exclusão e rodapé Modelo/Diagnóstico/Sobre.
// O fluxo de importação (escolher → copiar → gravar sessão → navegar) mora aqui.

import { Activity, Cpu, Download, Info, Music2, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon'
import ScreenHeader from '../components/ScreenHeader'
import SessionRow from '../components/SessionRow'
import { classifyDevice, deviceNotice } from '../lib/device'
import { formatBytes } from '../lib/format'
import { LinhaSeparator } from '../lib/native'
import { pickAudio } from '../lib/picker'
import {
  createSession,
  deleteSession,
  sessionPath,
  type SessionMeta,
  type SessionStatus,
} from '../lib/sessions'

/** Padrão quando o status real ainda não foi lido. */
export const MODEL_STATUS_NOT_DOWNLOADED = 'Modelo ainda não baixado'

/** Rótulo curto do status da sessão na lista. */
const SESSION_STATUS_LABEL: Record<SessionStatus, string> = {
  imported: 'Importada',
  separating: 'Separando',
  done: 'Pronta',
  error: 'Erro',
}

export interface HomeScreenProps {
  /** Chamado depois que a sessão foi importada e gravada, para abrir a Separação. */
  onImported: (session: SessionMeta) => void
  /** Abre a sessão: Mixer quando pronta, Separação nos outros estados. */
  onOpenSession: (session: SessionMeta) => void
  /** Apaga a sessão e recarrega lista/armazenamento; pode rejeitar. */
  onDeleteSession: (session: SessionMeta) => Promise<void>
  /** Navegação para as telas de rodapé. */
  onOpenModel: () => void
  onOpenDiagnostics: () => void
  onOpenAbout: () => void
  /** Sessões a listar; vazio/omitido mostra o estado vazio. */
  sessions?: SessionMeta[]
  /** true enquanto a lista e o total de armazenamento são carregados. */
  loading?: boolean
  /** Total de bytes ocupado pelas sessões; `null` enquanto desconhecido. */
  storageTotal?: number | null
  /** Status do modelo; padrão "Modelo ainda não baixado". */
  modelStatus?: string
  /** true quando o modelo está baixado (chip "pronto"). */
  modelReady?: boolean
}

/** Nome da música, sem a extensão do arquivo. */
export function sessionName(fileName: string): string {
  const base = fileName.replace(/\.[^./\\]+$/, '').trim()
  return base.length > 0 ? base : 'Música'
}

/** Mensagem em pt-BR para uma falha de arquivo (o nativo já manda a razão). */
function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  if (!text || text === '[object Object]') return 'Falha ao acessar o arquivo.'
  return text
}

/** Ação principal de uma sessão: erro oferece nova tentativa. */
function actionLabel(status: SessionStatus): string {
  return status === 'error' ? 'Tentar de novo' : 'Abrir'
}

/** Devolve o foco ao botão ⋯ da linha que abriu a confirmação. */
function focusSessionMenu(sessionId: string) {
  const buttons = document.querySelectorAll<HTMLElement>('[data-session-id]')
  for (const button of buttons) {
    if (button.dataset.sessionId === sessionId) {
      button.focus()
      return
    }
  }
}

export default function HomeScreen({
  onImported,
  onOpenSession,
  onDeleteSession,
  onOpenModel,
  onOpenDiagnostics,
  onOpenAbout,
  sessions = [],
  loading = false,
  storageTotal = null,
  modelStatus = MODEL_STATUS_NOT_DOWNLOADED,
  modelReady = false,
}: HomeScreenProps) {
  const [importing, setImporting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<SessionMeta | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // Aviso de RAM do aparelho (4 GB → "warn"; abaixo de 3,5 GiB → "blocked").
  const [deviceWarning, setDeviceWarning] = useState<{
    text: string
    blocked: boolean
  } | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const importRef = useRef<HTMLButtonElement>(null)

  // Chip discreto de memória: importar/ouvir seguem liberados nos dois casos.
  useEffect(() => {
    let active = true
    LinhaSeparator.deviceInfo()
      .then((info) => {
        if (!active) return
        const text = deviceNotice(info.totalRamBytes)
        setDeviceWarning(
          text
            ? { text, blocked: classifyDevice(info.totalRamBytes) === 'blocked' }
            : null,
        )
      })
      .catch(() => {
        // sem plugin (navegador): nenhum aviso, a Home continua normal
      })
    return () => {
      active = false
    }
  }, [])

  // Ao abrir a confirmação, o foco entra no diálogo (o botão Cancelar).
  useEffect(() => {
    if (pendingDelete) cancelRef.current?.focus()
  }, [pendingDelete])

  // Esc cancela e devolve o foco ao ⋯ da linha.
  useEffect(() => {
    if (!pendingDelete) return
    const sessionId = pendingDelete.id
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || deletingId) return
      event.preventDefault()
      setPendingDelete(null)
      window.requestAnimationFrame(() => focusSessionMenu(sessionId))
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [pendingDelete, deletingId])

  async function chooseMusic() {
    if (importing) return
    setMessage(null)

    let picked
    try {
      picked = await pickAudio()
    } catch (err) {
      setMessage(`Não foi possível abrir o seletor: ${errorText(err)}`)
      return
    }
    if (!picked) return

    setImporting(true)
    const id = crypto.randomUUID()
    try {
      const imported = await LinhaSeparator.importAudio({
        uri: picked.uri,
        name: picked.name,
        sessionId: id,
      })
      const sourceFile = imported.path.split('/').pop() ?? 'source'
      const session = await createSession({
        id,
        name: sessionName(picked.name),
        source: sessionPath(id, sourceFile),
        durationSec: imported.durationSec,
        sampleRate: imported.sampleRate,
      })
      onImported(session)
    } catch (err) {
      // Nada de sessão pela metade: o nativo já apagou o source parcial.
      await deleteSession(id).catch(() => {
        // a pasta pode nem ter sido criada (bloqueio na validação)
      })
      setMessage(errorText(err))
    } finally {
      setImporting(false)
    }
  }

  function closeDelete() {
    if (deletingId) return
    const sessionId = pendingDelete?.id
    setPendingDelete(null)
    if (sessionId) window.requestAnimationFrame(() => focusSessionMenu(sessionId))
  }

  async function confirmDelete() {
    const target = pendingDelete
    if (!target || deletingId || target.status === 'separating') return

    setDeletingId(target.id)
    setMessage(null)
    try {
      await onDeleteSession(target)
      setPendingDelete(null)
      // A linha sumiu: o foco vai para a ação principal da Home.
      window.requestAnimationFrame(() => importRef.current?.focus())
    } catch (err) {
      setMessage(`Não foi possível apagar a sessão: ${errorText(err)}`)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <main className="mobile-board home-screen">
      <ScreenHeader title="LINHA" />

      <section className="home-body" aria-label="Início" aria-busy={loading}>
        <div className="home-summary">
          <div className="home-chips">
            <span className={`model-chip${modelReady ? ' model-chip-ready' : ''}`} role="status">
              <span className="model-chip-dot" aria-hidden="true" />
              {modelStatus}
            </span>
            {deviceWarning ? (
              <span
                className={`model-chip device-chip${deviceWarning.blocked ? ' device-chip-blocked' : ''}`}
                role="status"
              >
                <span className="model-chip-dot" aria-hidden="true" />
                {deviceWarning.text}
              </span>
            ) : null}
          </div>
          {storageTotal !== null ? (
            <span className="storage-total mono" aria-label="Armazenamento usado">
              {formatBytes(storageTotal)}
            </span>
          ) : null}
        </div>

        <div className="home-actions">
          {!modelReady ? (
            <button type="button" className="btn btn-primary" onClick={onOpenModel}>
              <Icon icon={Download} />
              Baixar modelo (136 MB)
            </button>
          ) : null}
          <button
            ref={importRef}
            type="button"
            className={`btn ${modelReady ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => void chooseMusic()}
            disabled={importing}
            aria-busy={importing}
          >
            <Icon icon={Music2} />
            {importing ? 'Importando…' : 'Escolher música'}
          </button>
          {!modelReady ? (
            <p className="model-note">
              O modelo é necessário para separar; importar e ouvir funcionam sem ele.
            </p>
          ) : null}
        </div>

        {message ? (
          <p className="home-message" role="status">
            {message}
          </p>
        ) : null}

        {loading && sessions.length === 0 ? (
          <p className="loading-state" role="status">
            Carregando sessões…
          </p>
        ) : sessions.length === 0 ? (
          <p className="empty-state">Nenhuma sessão ainda</p>
        ) : (
          <ul className="session-list">
            {sessions.map((session) => (
              <SessionRow
                key={session.id}
                sessionId={session.id}
                name={session.name}
                durationSec={session.durationSec}
                createdAt={session.createdAt}
                status={SESSION_STATUS_LABEL[session.status]}
                actionLabel={actionLabel(session.status)}
                onOpen={() => onOpenSession(session)}
                onDelete={() => setPendingDelete(session)}
                deleteDisabled={session.status === 'separating' || deletingId !== null}
              />
            ))}
          </ul>
        )}
      </section>

      {pendingDelete ? (
        <div
          className="delete-scrim"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeDelete()
          }}
        >
          <div
            className="delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-confirm-title"
            aria-describedby="delete-confirm-text"
          >
            <p id="delete-confirm-title" className="delete-dialog-title">
              Apagar “{pendingDelete.name}”?
            </p>
            <p id="delete-confirm-text" className="delete-dialog-text">
              A fonte, os stems e os peaks serão apagados deste aparelho.
            </p>
            <div className="delete-dialog-actions">
              <button
                ref={cancelRef}
                type="button"
                className="btn"
                onClick={closeDelete}
                disabled={deletingId !== null}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn delete-dialog-ok"
                onClick={() => void confirmDelete()}
                disabled={deletingId !== null}
              >
                {deletingId ? 'Apagando…' : <><Icon icon={Trash2} />Apagar</>}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <nav className="home-footer" aria-label="Navegação">
        <button type="button" className="footer-link" onClick={onOpenModel}>
          <Icon icon={Cpu} />
          Modelo
        </button>
        <button type="button" className="footer-link" onClick={onOpenDiagnostics}>
          <Icon icon={Activity} />
          Diagnóstico
        </button>
        <button type="button" className="footer-link" onClick={onOpenAbout}>
          <Icon icon={Info} />
          Sobre
        </button>
      </nav>
    </main>
  )
}
