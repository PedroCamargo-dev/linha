// Cabeçalho de tela: wordmark/título + ação de voltar opcional. 1px rule embaixo, alvo >= 44px.

export interface ScreenHeaderProps {
  title: string
  /** Ação de voltar; sem `onBack`, renderiza só o título (ex.: Home). */
  onBack?: () => void
  /** Rótulo acessível do botão de voltar. */
  backLabel?: string
}

export default function ScreenHeader({ title, onBack, backLabel = 'Voltar' }: ScreenHeaderProps) {
  return (
    <header className="screen-header">
      {onBack ? (
        <button type="button" className="screen-header-back" onClick={onBack} aria-label={backLabel}>
          <span aria-hidden="true">←</span>
        </button>
      ) : (
        <span className="screen-header-spacer" aria-hidden="true" />
      )}
      <h1 className="screen-header-title">{title}</h1>
      <span className="screen-header-spacer" aria-hidden="true" />
    </header>
  )
}
