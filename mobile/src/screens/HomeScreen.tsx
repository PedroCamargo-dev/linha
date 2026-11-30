// Tela Home da Linha APK v1.
// Wordmark LINHA, status do modelo, botão primário "Escolher música",
// lista de sessões (vazia: "Nenhuma sessão ainda") e rodapé Modelo/Diagnóstico/Sobre.
// O fluxo de importação (escolher → copiar → gravar sessão → navegar) mora aqui.

import { useState } from 'react'
import ScreenHeader from '../components/ScreenHeader'
import SessionRow, { type SessionRowProps } from '../components/SessionRow'
import { LinhaSeparator } from '../lib/native'
import { pickAudio } from '../lib/picker'
import { createSession, deleteSession, sessionPath, type SessionMeta } from '../lib/sessions'

/** Padrão quando o status real ainda não foi lido. */
export const MODEL_STATUS_NOT_DOWNLOADED = 'Modelo ainda não baixado'

export interface HomeScreenProps {
  /** Chamado depois que a sessão foi importada e gravada, para abrir a Separação. */
  onImported: (session: SessionMeta) => void
  /** Navegação para as telas de rodapé. */
  onOpenModel: () => void
  onOpenDiagnostics: () => void
  onOpenAbout: () => void
  /** Sessões a listar; vazio/omitido mostra o estado vazio. */
  sessions?: SessionRowProps[]
  /** Status do modelo; padrão "Modelo ainda não baixado". */
  modelStatus?: string
}

/** Nome da música, sem a extensão do arquivo. */
export function sessionName(fileName: string): string {
  const base = fileName.replace(/\.[^./\\]+$/, '').trim()
  return base.length > 0 ? base : 'Música'
}

/** Mensagem em pt-BR para uma falha de importação (o nativo já manda a razão). */
function importErrorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  if (!text || text === '[object Object]') return 'Falha ao importar o áudio.'
  return text
}

export default function HomeScreen({
  onImported,
  onOpenModel,
  onOpenDiagnostics,
  onOpenAbout,
  sessions = [],
  modelStatus = MODEL_STATUS_NOT_DOWNLOADED,
}: HomeScreenProps) {
  const [importing, setImporting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function chooseMusic() {
    if (importing) return
    setMessage(null)

    let picked
    try {
      picked = await pickAudio()
    } catch (err) {
      setMessage(`Não foi possível abrir o seletor: ${importErrorText(err)}`)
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
      setMessage(importErrorText(err))
    } finally {
      setImporting(false)
    }
  }

  return (
    <main className="mobile-board home-screen">
      <ScreenHeader title="LINHA" />

      <section className="home-body" aria-label="Início">
        <p className="model-status" role="status">
          {modelStatus}
        </p>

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

        {sessions.length === 0 ? (
          <p className="empty-state">Nenhuma sessão ainda</p>
        ) : (
          <ul className="session-list">
            {sessions.map((session) => (
              <SessionRow
                key={`${session.name}-${session.createdAt}`}
                name={session.name}
                durationSec={session.durationSec}
                createdAt={session.createdAt}
                status={session.status}
              />
            ))}
          </ul>
        )}
      </section>

      <nav className="home-footer" aria-label="Links">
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
