// Linha de sessão: apresentacional, sem depender de `sessions.ts`.
// Nome, duração, data e status; menu local com Abrir/Apagar (alvos >= 44px).

import { FolderOpen, MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import Icon from './Icon'

export interface SessionRowProps {
  sessionId: string
  name: string
  durationSec: number
  createdAt: string | number | Date
  status: string
  /** Rótulo da ação principal; `Tentar de novo` para sessões em erro. */
  actionLabel?: string
  onOpen: () => void
  onDelete: () => void
  /** Desabilita `Apagar` enquanto a sessão separa ou já está sendo apagada. */
  deleteDisabled?: boolean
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

export default function SessionRow({
  sessionId,
  name,
  durationSec,
  createdAt,
  status,
  actionLabel = 'Abrir',
  onOpen,
  onDelete,
  deleteDisabled = false,
}: SessionRowProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const createdLabel = formatCreatedAt(createdAt)

  function open() {
    setMenuOpen(false)
    onOpen()
  }

  function remove() {
    setMenuOpen(false)
    onDelete()
  }

  return (
    <li className="session-row session-row-menu">
      <div className="session-line">
        <button
          type="button"
          className="session-main"
          onClick={open}
          aria-label={`${actionLabel} ${name}`}
        >
          <span className="session-name">{name}</span>
          <span className="session-meta mono">
            {formatDuration(durationSec)}
            {createdLabel ? ` · ${createdLabel}` : ''}
          </span>
        </button>
        <span className="session-status">{status}</span>
        <button
          type="button"
          className="session-menu"
          data-session-id={sessionId}
          onClick={() => setMenuOpen((open) => !open)}
          aria-expanded={menuOpen}
          aria-label={`Ações de ${name}`}
        >
          <Icon icon={MoreHorizontal} />
        </button>
      </div>

      {menuOpen ? (
        <div className="session-actions">
          <button type="button" className="btn session-action" onClick={open}>
            <Icon icon={actionLabel === 'Tentar de novo' ? RotateCcw : FolderOpen} />
            {actionLabel}
          </button>
          <button
            type="button"
            className="btn session-action"
            onClick={remove}
            disabled={deleteDisabled}
          >
            <Icon icon={Trash2} />
            Apagar
          </button>
        </div>
      ) : null}
    </li>
  )
}
