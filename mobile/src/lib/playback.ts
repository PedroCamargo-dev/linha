// Regras puras do playback dos stems: quando um stem está fora do relógio e
// como o tempo aparece na UI. Sem DOM/Web Audio aqui — `playback.test.ts` roda
// no Node e o resto do player é verificado no aparelho.

/** Deriva máxima (30 ms) entre o relógio e um stem antes de corrigir. */
export const DRIFT_THRESHOLD_SEC = 0.03

/**
 * `true` quando `stemTime` está mais de `threshold` segundos fora de
 * `masterTime`, nos dois sentidos. Metadados ausentes (`NaN`/`Infinity`) nunca
 * pedem correção. Pura.
 */
export function needsDriftCorrection(
  masterTime: number,
  stemTime: number,
  threshold = DRIFT_THRESHOLD_SEC,
): boolean {
  if (!Number.isFinite(masterTime) || !Number.isFinite(stemTime)) return false
  return Math.abs(masterTime - stemTime) > threshold
}

/**
 * Relógio curto `m:ss` do transporte. Arredonda para baixo (o slider mostra o
 * segundo cheio) e normaliza entradas inválidas para `0:00`. Pura.
 */
export function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${rest.toString().padStart(2, '0')}`
}
