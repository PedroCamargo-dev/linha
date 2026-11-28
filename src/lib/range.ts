export type ExportRangeMode = 'all' | 'loop' | 'punch'

type RangeSource = {
  loop: { enabled: boolean; start: number; end: number }
  punch: { enabled: boolean; in: number; out: number }
}

/**
 * Timeline window an export should cover. "Só o loop" and "só o punch" fall
 * back to the whole song when the range is off or empty, instead of writing an
 * empty file.
 */
export function exportRangeOf(project: RangeSource, mode: ExportRangeMode): { from: number; to: number } | undefined {
  if (mode === 'loop' && project.loop.enabled && project.loop.end > project.loop.start) {
    return { from: project.loop.start, to: project.loop.end }
  }
  if (mode === 'punch' && project.punch.enabled && project.punch.out > project.punch.in) {
    return { from: project.punch.in, to: project.punch.out }
  }
  return undefined
}

export function rangeSeconds(range: { from: number; to: number } | undefined, total: number): number {
  return range ? Math.max(0, range.to - range.from) : total
}
