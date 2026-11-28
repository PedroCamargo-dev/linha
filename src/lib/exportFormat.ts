import type { ExportContainer } from '../types'

export const CONTAINERS: ExportContainer[] = ['wav', 'flac', 'mp3', 'ogg']

export function containerLabel(container: ExportContainer): string {
  switch (container) {
    case 'wav':
      return 'WAV'
    case 'flac':
      return 'FLAC (lossless)'
    case 'mp3':
      return 'MP3 320k'
    case 'ogg':
      return 'OGG Vorbis'
  }
}

/** Lossy containers cannot carry float or 24-bit dither the same way. */
export function isLossy(container: ExportContainer): boolean {
  return container === 'mp3' || container === 'ogg'
}

/** Maximum useful source depth for a container. */
export function sourceDepthFor(container: ExportContainer, format: '16' | '24' | '32f'): '16' | '24' {
  if (format === '16') return '16'
  if (container === 'wav') return format === '32f' ? '24' : '24'
  return '24'
}

export function containerAvailable(
  container: ExportContainer,
  encoders: { flac: boolean; mp3: boolean; ogg: boolean },
): boolean {
  if (container === 'wav') return true
  return encoders[container]
}
