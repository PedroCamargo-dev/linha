// Cálculos puros do progresso da separação (Task 12).
// O evento nativo é por etapa; aqui só derivamos percentual e ETA para a UI.

import type { SeparationStage } from './native'

/** Rótulo de cada etapa da separação na UI (pt-BR). */
export const STAGE_LABEL: Record<SeparationStage, string> = {
  decode: 'Decodificando',
  model: 'Carregando modelo',
  separate: 'Separando',
  write: 'Gravando stems',
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value <= 0) return 0
  if (value >= 100) return 100
  return value
}

/**
 * Percentual 0–100 da etapa atual.
 *
 * `separate` tem trechos (`chunk`/`chunks`); as demais etapas são sentinela:
 * emitem `0/0` no início (0%) e `1/1` no fim (100%). Pura.
 */
export function progressPercent(
  stage: SeparationStage,
  chunk: number,
  chunks: number,
): number {
  if (!Number.isFinite(chunks) || chunks <= 0) return 0
  if (stage === 'separate') {
    if (!Number.isFinite(chunk) || chunk <= 0) return 0
    return clampPercent((chunk / chunks) * 100)
  }
  return 100
}

/**
 * Estimativa de segundos restantes a partir do ritmo médio dos trechos.
 *
 * `null` antes do primeiro trecho (ou sem total); 0 no último trecho. Pura.
 */
export function etaSeconds(
  elapsedSec: number,
  chunk: number,
  chunks: number,
): number | null {
  if (!Number.isFinite(chunk) || chunk <= 0) return null
  if (!Number.isFinite(chunks) || chunks <= 0) return null
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return 0

  const remaining = (elapsedSec / chunk) * (chunks - chunk)
  return remaining > 0 ? remaining : 0
}
