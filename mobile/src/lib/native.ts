// Wrapper TS do plugin nativo Capacitor `LinhaSeparator`.
// `Stem` vive em ./stems (fonte canônica); aqui só reexportamos, nunca redefinimos.

import { registerPlugin } from '@capacitor/core'
import type { PluginListenerHandle } from '@capacitor/core'
import type { Stem } from './stems'

// `Stem` é reexportado a partir da fonte canônica; não é redefinido aqui.
export type { Stem }

/** Status do modelo no dispositivo (espelha ModelInfo no Kotlin). */
export interface ModelStatus {
  /** true só quando o arquivo existe com exatamente 136.428.532 bytes. */
  present: boolean
  /** Tamanho real encontrado, em bytes. */
  bytes: number
  /** Versão do modelo. */
  version: string
}

/** Evento `downloadProgress` emitido pelo downloader nativo. */
export interface DownloadProgress {
  /** Bytes já gravados no `.part` ou no arquivo final. */
  received: number
  /** Total esperado em bytes; `-1` quando o servidor não informa. */
  total: number
}

/** Opções de `importAudio`. */
export interface ImportAudioOptions {
  /** URI do arquivo escolhido (`content://` ou `file://`). */
  uri: string
  /** Nome original, usado para derivar a extensão de `source.<ext>`. */
  name: string
  /** Id da sessão; o arquivo vai para `sessions/<id>/source.<ext>`. */
  sessionId: string
}

/** Resultado de `importAudio`; `path` é absoluto (dentro de `filesDir`). */
export interface ImportedAudio {
  path: string
  durationSec: number
  sampleRate: number
}

/** Contrato do plugin nativo LinhaSeparator. */
export interface LinhaSeparatorPlugin {
  /** Lê o status do modelo em files/models no app. */
  modelStatus(): Promise<ModelStatus>
  /** Sonda, valida e copia o áudio escolhido para `files/sessions/<id>`. */
  importAudio(options: ImportAudioOptions): Promise<ImportedAudio>
  /** Baixa (ou retoma) o modelo; emite `downloadProgress`. */
  downloadModel(): Promise<{ path: string; bytes: number }>
  /** Interrompe o download preservando o `.part` para retomar. */
  cancelDownload(): Promise<void>
  /** Apaga o modelo final e qualquer `.part`. */
  deleteModel(): Promise<void>
  /** Assina o progresso do download. */
  addListener(
    event: 'downloadProgress',
    listener: (progress: DownloadProgress) => void,
  ): Promise<PluginListenerHandle>
}

/** Plugin nativo LinhaSeparator. */
export const LinhaSeparator = registerPlugin<LinhaSeparatorPlugin>('LinhaSeparator')

/** Formata o status do modelo para a UI (pt-BR). Pura. */
export function formatModelStatus(info: ModelStatus): string {
  return info.present ? 'Modelo pronto' : 'Modelo ainda não baixado'
}

/**
 * Assina `downloadProgress` e devolve um cancelamento síncrono e idempotente,
 * adequado ao `return` de um `useEffect`.
 */
export function onDownloadProgress(
  listener: (progress: DownloadProgress) => void,
): () => void {
  let done = false
  const handle = LinhaSeparator.addListener('downloadProgress', listener)
  return () => {
    if (done) return
    done = true
    void handle
      .then((registered) => registered.remove())
      .catch(() => {
        // sem listener para remover
      })
  }
}
