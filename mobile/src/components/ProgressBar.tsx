// Barra de progresso acessível da separação.
// Tokens apenas, 1px de borda, raio <= 2px, sem glow; alvo não interativo.

export interface ProgressBarProps {
  /** Percentual 0..100 (valores fora da faixa são grampeados). */
  value: number
  /** Rótulo acessível do progresso. */
  label: string
}

/** Percentual inteiro dentro de 0..100. Pura. */
function normalizedPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

export default function ProgressBar({ value, label }: ProgressBarProps) {
  const percent = normalizedPercent(value)
  return (
    <div
      className="progress-bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}%`}
    >
      <span className="progress-bar-fill" style={{ width: `${percent}%` }} />
    </div>
  )
}
