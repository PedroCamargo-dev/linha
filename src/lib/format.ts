export function fmtTime(s: number): string {
  const v = Math.max(0, s)
  const m = Math.floor(v / 60)
  const sec = Math.floor(v % 60)
  const cs = Math.floor((v % 1) * 100)
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

export function fmtShort(s: number): string {
  const v = Math.max(0, s)
  const m = Math.floor(v / 60)
  const sec = Math.floor(v % 60)
  return `${m}:${String(sec).padStart(2, '0')}`
}

export function fmtDb(gain: number): string {
  if (gain <= 0.0001) return '−∞'
  const db = 20 * Math.log10(gain)
  const v = Math.round(db * 10) / 10
  if (v === 0) return '0.0'
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`
}

export function fmtPan(p: number): string {
  if (Math.abs(p) < 0.02) return 'C'
  return `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 100)}`
}

export function barsBeats(seconds: number, bpm: number, beatsPerBar: number): string {
  const beat = 60 / bpm
  const total = seconds / beat
  const bar = Math.floor(total / beatsPerBar) + 1
  const b = Math.floor(total % beatsPerBar) + 1
  const tick = Math.floor((total % 1) * 4) + 1
  return `${bar}.${b}.${tick}`
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}
