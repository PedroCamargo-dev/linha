export const CHANNEL_LAYOUTS = [1, 2, 4, 6] as const
export type ChannelCount = (typeof CHANNEL_LAYOUTS)[number]

export const DEFAULT_CHANNELS: ChannelCount = 2

/** Clamp any number to a supported layout (1, 2, 4 or 6). */
export function layoutOf(channels: number | undefined): ChannelCount {
  const n = Math.round(channels ?? 2)
  let best: ChannelCount = 2
  for (const c of CHANNEL_LAYOUTS) if (Math.abs(c - n) < Math.abs(best - n)) best = c
  return best
}

/** How many stereo pairs a layout has (4.0 → 2 pairs). */
export function pairCount(channels: ChannelCount): number {
  return Math.floor(channels / 2)
}

export function panForPair(pans: number[] | undefined, pair: number, fallback: number): number {
  const v = pans?.[pair]
  return typeof v === 'number' ? Math.max(-1, Math.min(1, v)) : pair === 0 ? fallback : 0
}

/** Which merger input a clip feeds: its own channel, wrapped into the layout. */
export function clipChannelOf(clip: { channel?: number }, channels: ChannelCount): number {
  const index = Math.round(clip.channel ?? 0)
  if (!Number.isFinite(index) || index <= 0) return 0
  return Math.min(channels - 1, index)
}

/** Which stereo pair of a destination a send feeds, clamped to the layout. */
export function sendPairOf(toPair: number | undefined, destinationChannels: ChannelCount): number {
  const pair = Math.max(0, Math.round(toPair ?? 0))
  return Math.min(pair, Math.max(0, pairCount(destinationChannels) - 1))
}

/** Speaker layout label, as the mixer would show it. */
export function layoutName(channels: ChannelCount): string {
  switch (channels) {
    case 1:
      return 'mono'
    case 2:
      return 'estéreo'
    case 4:
      return 'quadrafônico (4.0)'
    case 6:
      return '6 canais (3 pares)'
  }
}
