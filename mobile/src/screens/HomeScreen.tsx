// Tela Home da Linha APK v1.
// Wordmark LINHA, chip do modelo, total de armazenamento, botão primário
// "Escolher música", lista de sessões (vazia/carregando) com Abrir/Apagar,
// confirmação de exclusão e rodapé Modelo/Diagnóstico/Sobre.
// O fluxo de importação (escolher → copiar → gravar sessão → navegar) mora aqui.

import { useState } from 'react'
import ScreenHeader from '../components/ScreenHeader'
import SessionRow from '../components/SessionRow'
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

  async function confirmDelete() {
    const target = pendingDelete
    if (!target || deletingId || target.status === 'separating') return

    setDeletingId(target.id)
    setMessage(null)
    try {
      await onDeleteSession(target)
      setPendingDelete(null)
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
          <span className={`model-chip${modelReady ? ' model-chip-ready' : ''}`} role="status">
            <span className="model-chip-dot" aria-hidden="true" />
            {modelStatus}
          </span>
          {storageTotal !== null ? (
            <span className="storage-total mono" aria-label="Armazenamento usado">
              {formatBytes(storageTotal)}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void chooseMusic()}
          disabled={importing}
          aria-busy={importing}
        >
          {importing ? 'Importando…' : 'Escolher música'}
        </button>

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

        {pendingDelete ? (
          <div
            className="delete-confirm"
            role="alertdialog"
            aria-labelledby="delete-confirm-title"
            aria-describedby="delete-confirm-text"
          >
            <p id="delete-confirm-title" className="delete-confirm-title">
              Apagar “{pendingDelete.name}”?
            </p>
            <p id="delete-confirm-text" className="delete-confirm-text">
              A fonte, os stems e os peaks serão apagados deste aparelho.
            </p>
            <div className="delete-confirm-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setPendingDelete(null)}
                disabled={deletingId !== null}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn delete-confirm-ok"
                onClick={() => void confirmDelete()}
                disabled={deletingId !== null}
              >
                {deletingId ? 'Apagando…' : 'Apagar'}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <nav className="home-footer" aria-label="Navegação">
        <button type="button" className="footer-link" onClick={onOpenModel}>
          Modelo
        </button>
        <button type="button" className="footer-link" onClick={onOpenDiagnostics}>
          Diagnóstico
        </button>
        <button type="button" className="footer-link" onClick={onOpenAbout}>
          Sobre
        </button>
      </nav>
    </main>
  )
}
