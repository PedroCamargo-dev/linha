// Linha de sessão: apresentacional, sem depender de `sessions.ts`.
// Props: nome, duração, data de criação e status. 1px rules, alvo >= 44px.

export interface SessionRowProps {
  name: string
  durationSec: number
  createdAt: string | number | Date
  status: string
}

/** Formata duração como m:ss (ou h:mm:ss) com números tabulares. */
export function formatDuration(durationSec: number): string {
  const total = Number.isFinite(durationSec) ? Math.max(0, Math.round(durationSec)) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes)
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

/** Formata a data de criação em pt-BR; retorna string vazia se inválida. */
export function formatCreatedAt(createdAt: string | number | Date): string {
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('pt-BR')
}

export default function SessionRow({ name, durationSec, createdAt, status }: SessionRowProps) {
  const createdLabel = formatCreatedAt(createdAt)
  return (
    <li className="session-row">
      <span className="session-main">
        <span className="session-name">{name}</span>
        <span className="session-meta mono">
          {formatDuration(durationSec)}
          {createdLabel ? ` · ${createdLabel}` : ''}
        </span>
      </span>
      <span className="session-status">{status}</span>
    </li>
  )
}
