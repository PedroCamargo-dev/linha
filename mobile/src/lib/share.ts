// Compartilhamento dos stems e do mix renderizado.
//
// O plugin nativo soma os seis stems com o estado atual do mixer
// (`renderMix` → `sessions/<id>/mix.wav`); o card compartilha o WAV cru. Em
// ambos os casos o `file://` resolvido por `Filesystem.getUri` vai para
// `Share.share`, cujo FileProvider precisa da entrada `files-path` no
// `file_paths.xml` do Android (ver Task 14).

import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { StemState } from './mix'
import { LinhaSeparator } from './native'
import { sessionPath, type PeakBucket } from './sessions'
import { STEM_LABEL, type Stem } from './stems'

/** Título padrão do mix no menu de compartilhamento (pt-BR). */
const MIX_TITLE = 'Mixagem'

/**
 * Agrega os envelopes de `peaks` em exatamente `width` buckets: o mínimo dos
 * mínimos e o máximo dos máximos de cada faixa proporcional. Lista vazia vira
 * uma linha reta (`width` buckets `[0, 0]`); `width` não positivo vira `[]`.
 * Pura.
 */
export function waveformBuckets(
  peaks: ReadonlyArray<readonly [number, number]>,
  width: number,
): PeakBucket[] {
  const count = Math.max(0, Math.floor(width))
  if (count === 0) return []

  const buckets: PeakBucket[] = []
  for (let index = 0; index < count; index += 1) {
    if (peaks.length === 0) {
      buckets.push([0, 0])
      continue
    }

    const from = Math.floor((index * peaks.length) / count)
    const to = Math.max(from + 1, Math.floor(((index + 1) * peaks.length) / count))

    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    for (let cursor = from; cursor < to && cursor < peaks.length; cursor += 1) {
      const bucket = peaks[cursor]
      if (!bucket) continue
      min = Math.min(min, bucket[0])
      max = Math.max(max, bucket[1])
    }
    buckets.push(Number.isFinite(min) && Number.isFinite(max) ? [min, max] : [0, 0])
  }
  return buckets
}

/**
 * true quando a rejeição do `Share.share` é o usuário fechando o menu (o
 * plugin Android rejeita com "Share canceled"). Não é um erro para mostrar.
 * Pura.
 */
export function isShareCancelled(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : typeof error === 'object' && error !== null
          ? (error as { message?: unknown }).message
          : ''
  return typeof message === 'string' && /cancel/i.test(message)
}

/**
 * Compartilha o WAV de um stem. `title` vira o assunto do share sheet; por
 * padrão, o rótulo pt-BR do stem (`Vocal`, `Bateria`, …).
 */
export async function shareStem(
  sessionId: string,
  stem: Stem,
  title: string = STEM_LABEL[stem],
): Promise<void> {
  const { uri } = await Filesystem.getUri({
    path: sessionPath(sessionId, `stems/${stem}.wav`),
    directory: Directory.Data,
  })
  await Share.share({ title, url: uri })
}

/**
 * Renderiza o mix com o estado atual dos seis canais e compartilha o
 * `mix.wav`. Os mapas são os valores crus da UI (volume, mute, solo, pan); a
 * regra de solo/mute é aplicada pelo `MixRenderer` nativo, como no playback.
 */
export async function shareMix(sessionId: string, states: StemState[]): Promise<void> {
  const gains = {} as Record<Stem, number>
  const mutes = {} as Record<Stem, boolean>
  const solos = {} as Record<Stem, boolean>
  const pans = {} as Record<Stem, number>

  for (const state of states) {
    gains[state.stem] = state.volume
    mutes[state.stem] = state.mute
    solos[state.stem] = state.solo
    pans[state.stem] = state.pan
  }

  const { path } = await LinhaSeparator.renderMix({
    sessionId,
    gains,
    mutes,
    solos,
    pans,
  })

  const { uri } = await Filesystem.getUri({ path, directory: Directory.Data })
  await Share.share({ title: MIX_TITLE, url: uri })
}
