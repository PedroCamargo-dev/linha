// Regras de limite de importação (duração + espaço em disco).
// Espelha a política de importação em Kotlin (Task 6, a autoridade); a UI e os testes usam os mesmos valores.
// 1 MB = 1.000.000 bytes (decimal).

/** Duração máxima aceita para importação, em segundos (10 minutos). */
export const MAX_DURATION_SEC = 600

/** Bytes por minuto de áudio de trabalho. */
export const WORK_BYTES_PER_MIN = 85_000_000

/** Bytes fixos reservados por sessão. */
export const BASE_BYTES = 200_000_000

/** Tamanho do modelo a baixar quando ele ainda não está no aparelho. */
export const MODEL_BYTES = 136_428_532

/** Bytes necessários em disco para importar `durationSec` de áudio. */
export function requiredBytes(durationSec: number, hasModel: boolean): number {
  return (durationSec / 60) * WORK_BYTES_PER_MIN + BASE_BYTES + (hasModel ? 0 : MODEL_BYTES)
}

/**
 * Quanto falta de espaço livre para importar/separar, em bytes.
 * `0` quando o espaço já cobre [requiredBytes]. Pura.
 */
export function spaceShortfall(durationSec: number, freeBytes: number, hasModel: boolean): number {
  const required = requiredBytes(durationSec, hasModel)
  return Number.isFinite(freeBytes) ? Math.max(0, required - freeBytes) : required
}

export interface CanImportResult {
  ok: boolean
  reason?: 'duration' | 'space'
}

/**
 * Verifica se uma música pode ser importada.
 * - `durationSec <= 0` ou `> MAX_DURATION_SEC` → `{ ok: false, reason: 'duration' }`
 * - espaço livre insuficiente (`freeBytes < requiredBytes`) → `{ ok: false, reason: 'space' }`
 */
export function canImport(durationSec: number, freeBytes: number, hasModel: boolean): CanImportResult {
  if (!(durationSec > 0) || durationSec > MAX_DURATION_SEC) {
    return { ok: false, reason: 'duration' }
  }
  if (freeBytes < requiredBytes(durationSec, hasModel)) {
    return { ok: false, reason: 'space' }
  }
  return { ok: true }
}
