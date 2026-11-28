export type HealthSample = { atMs: number; ctxTime: number }

export type HealthReport = {
  glitches: number
  maxLagMs: number
  seconds: number
  perMinute: number
}

/**
 * Dropout detector for a real-time audio context.
 *
 * Chromium does not expose an underrun counter, but it does expose the audio
 * clock. When the render thread cannot keep up the clock falls behind wall
 * time, so a sustained lag is the audible glitch. This watches the two clocks
 * and counts episodes where the audio clock slips past `toleranceMs`.
 */
export class GlitchMonitor {
  private last: HealthSample | null = null
  private first: HealthSample | null = null
  private glitches = 0
  private maxLag = 0
  private toleranceMs: number

  constructor(toleranceMs = 25) {
    this.toleranceMs = toleranceMs
  }

  push(sample: HealthSample): boolean {
    if (!this.first) this.first = sample
    const prev = this.last
    this.last = sample
    if (!prev) return false
    const wall = sample.atMs - prev.atMs
    const audio = (sample.ctxTime - prev.ctxTime) * 1000
    const lag = wall - audio
    if (lag > this.toleranceMs) {
      this.glitches += 1
      this.maxLag = Math.max(this.maxLag, lag)
      return true
    }
    return false
  }

  reset() {
    this.last = null
    this.first = null
    this.glitches = 0
    this.maxLag = 0
  }

  report(nowMs?: number): HealthReport {
    const seconds =
      this.first && nowMs != null ? Math.max(0, (nowMs - this.first.atMs) / 1000) : 0
    return {
      glitches: this.glitches,
      maxLagMs: Math.round(this.maxLag * 10) / 10,
      seconds: Math.round(seconds * 10) / 10,
      perMinute: seconds > 0 ? Math.round((this.glitches / seconds) * 60 * 10) / 10 : 0,
    }
  }
}
