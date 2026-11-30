// Formatação de tamanhos para a UI mobile (pt-BR, unidades decimais).
// Fonte única do `formatBytes`; a Task 15 importa daqui em vez de duplicar.

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'] as const

/**
 * Formata bytes em unidades decimais pt-BR, com uma casa a partir de kB:
 * `136428532` → `"136,4 MB"`; `0` → `"0 B"`. Pura.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'

  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit += 1
  }
  // Evita exibir "1000,0 kB" quando o arredondamento cruza a unidade.
  if (unit > 0 && unit < UNITS.length - 1 && Number(value.toFixed(1)) >= 1000) {
    value /= 1000
    unit += 1
  }

  if (unit === 0) return `${Math.round(value)} B`
  return `${value.toFixed(1).replace('.', ',')} ${UNITS[unit]}`
}
