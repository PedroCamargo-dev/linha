// Tela Home da Linha APK v1.
// Wordmark LINHA, status do modelo, botão primário "Escolher música",
// lista de sessões (vazia: "Nenhuma sessão ainda") e rodapé Modelo/Diagnóstico/Sobre.

import ScreenHeader from '../components/ScreenHeader'
import SessionRow, { type SessionRowProps } from '../components/SessionRow'

/** Padrão quando o status real ainda não foi lido. */
export const MODEL_STATUS_NOT_DOWNLOADED = 'Modelo ainda não baixado'

export interface HomeScreenProps {
  /** Chamado ao tocar em "Escolher música". Task 6 liga o seletor real. */
  onChooseMusic: () => void
  /** Navegação para as telas de rodapé. */
  onOpenModel: () => void
  onOpenDiagnostics: () => void
  onOpenAbout: () => void
  /** Sessões a listar; vazio/omitido mostra o estado vazio. (Task 6 fornece.) */
  sessions?: SessionRowProps[]
  /** Status do modelo; padrão "Modelo ainda não baixado". */
  modelStatus?: string
}

export default function HomeScreen({
  onChooseMusic,
  onOpenModel,
  onOpenDiagnostics,
  onOpenAbout,
  sessions = [],
  modelStatus = MODEL_STATUS_NOT_DOWNLOADED,
}: HomeScreenProps) {
  return (
    <main className="mobile-board home-screen">
      <ScreenHeader title="LINHA" />

      <section className="home-body" aria-label="Início">
        <p className="model-status" role="status">
          {modelStatus}
        </p>

        <button type="button" className="btn btn-primary" onClick={onChooseMusic}>
          Escolher música
        </button>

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
