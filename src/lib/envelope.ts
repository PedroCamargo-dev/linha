/** value of an envelope at a given time, linear between points */
export function envelopeValueAt(
  points: Array<{ time: number; value: number; curve: 'linear' | 'hold' }>,
  t: number,
): number {
  if (!points.length) return 0
  const sorted = [...points].sort((a, b) => a.time - b.time)
  if (t <= sorted[0].time) {
    // two points at the same instant: the last one wins
    let value = sorted[0].value
    for (const p of sorted) {
      if (p.time !== sorted[0].time) break
      value = p.value
    }
    return value
  }
  const last = sorted[sorted.length - 1]
  if (t >= last.time) return last.value
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]
    const b = sorted[i]
    if (t <= b.time) {
      if (b.curve === 'hold') return a.value
      const span = b.time - a.time
      if (span <= 0) return b.value
      const k = (t - a.time) / span
      return a.value + (b.value - a.value) * k
    }
  }
  return last.value
}
