// Export sheet do Mixer: lista os seis stems com ícone e ação de compartilhar,
// mais o mix. O app só exporta WAV, então não há abas de formato. Abre com o
// foco no botão de fechar; `Esc` e o scrim fecham, e o Mixer devolve o foco ao
// botão Exportar. Tokens apenas, raio <= 2px, alvos >= 44px.

import {
  Drum,
  Guitar,
  Mic2,
  Music2,
  Piano,
  Share2,
  Sliders,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useId, useRef, type CSSProperties } from 'react'
import { STEM_COLOR, STEM_LABEL, STEM_UI_ORDER, type Stem } from '../lib/stems'
import Icon from './Icon'

/** Ícone de cada stem na lista de exportação. */
const STEM_ICON: Record<Stem, LucideIcon> = {
  vocals: Mic2,
  drums: Drum,
  bass: Sliders,
  other: Music2,
  piano: Piano,
  guitar: Guitar,
}

export interface ExportSheetProps {
  /** Stem sendo compartilhado, se algum. */
  sharingStem: Stem | null
  /** Mix em preparo. */
  sharingMix: boolean
  /** Erro de compartilhamento exibido dentro da sheet. */
  error?: string | null
  onShareStem: (stem: Stem) => void
  onShareMix: () => void
  onClose: () => void
}

export default function ExportSheet({
  sharingStem,
  sharingMix,
  error = null,
  onShareStem,
  onShareMix,
  onClose,
}: ExportSheetProps) {
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const sheetRef = useRef<HTMLElement | null>(null)
  const busy = sharingStem !== null || sharingMix

  useEffect(() => {
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab' || !sheetRef.current) return
      const focusable = sheetRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled)',
      )
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) return
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <>
      <div className="export-scrim" onClick={onClose} aria-hidden="true" />
      <section
        ref={sheetRef}
        className="export-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="export-head">
          <div className="export-head-text">
            <h2 className="export-title" id={titleId}>
              Exportar
            </h2>
            <p className="export-note">WAV · 6 stems</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="export-close"
            onClick={onClose}
            aria-label="Fechar exportação"
          >
            <Icon icon={X} size={20} />
          </button>
        </div>

        <div className="export-list">
          {STEM_UI_ORDER.map((stem) => {
            const Glyph = STEM_ICON[stem]
            const sharing = sharingStem === stem
            return (
              <button
                key={stem}
                type="button"
                className="export-row"
                style={{ '--k': STEM_COLOR[stem] } as CSSProperties}
                onClick={() => onShareStem(stem)}
                disabled={busy}
                aria-label={`Compartilhar stem de ${STEM_LABEL[stem]}`}
              >
                <Icon icon={Glyph} size={20} className="export-row-icon" />
                <span className="export-row-name">{STEM_LABEL[stem]}</span>
                <span className="export-row-action">
                  <Icon icon={Share2} />
                  {sharing ? 'Preparando…' : 'Compartilhar'}
                </span>
              </button>
            )
          })}
        </div>

        {error ? (
          <p className="export-error" role="alert">
            {error}
          </p>
        ) : null}

        <button
          type="button"
          className="btn export-mix"
          onClick={onShareMix}
          disabled={busy}
        >
          <Icon icon={Share2} />
          {sharingMix ? 'Preparando…' : 'Compartilhar mix'}
        </button>
      </section>
    </>
  )
}
