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

/**
 * Passos "redondos" (em segundos) aceitos na régua da timeline. O primeiro que
 * couber em 4–6 marcas define o espaçamento.
 */
export const RULER_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300] as const

/** Arredonda para 3 casas (evita `2.999999` no rótulo da régua). */
function roundTick(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * Marcas da régua para `duration` segundos: passo 1/2/5/10/15/30/60/120/300
 * que gera 3–5 intervalos (4–6 marcas), sempre com `0` e a duração. Pura.
 */
export function rulerTicks(duration: number): number[] {
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0
  if (total === 0) return [0]
  // Material muito curto não comporta 4 marcas com passo inteiro.
  if (total < 4) return [0, roundTick(total)]

  const step =
    RULER_STEPS.find((candidate) => total / candidate >= 3 && total / candidate <= 5) ??
    RULER_STEPS[0]

  const ticks: number[] = []
  for (let time = 0; time < total - 1e-9; time += step) {
    ticks.push(roundTick(time))
  }
  ticks.push(roundTick(total))
  return ticks
}

