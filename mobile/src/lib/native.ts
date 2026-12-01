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

/** Informações do aparelho para a política de execução (espelha DeviceInfo.kt). */
export interface DeviceInfo {
  /** RAM total reportada pelo ActivityManager, em bytes. */
  totalRamBytes: number
  /** true quando o Android classifica o aparelho como low-RAM. */
  isLowRam: boolean
  /** Núcleos disponíveis para o ONNX. */
  cores: number
  /** Espaço livre em `filesDir`, em bytes; `0` quando indisponível. */
  freeBytes: number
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

/** Etapas da separação, na ordem do pipeline nativo. */
export type SeparationStage = 'decode' | 'model' | 'separate' | 'write'

/** Evento `progress` emitido pelo serviço de separação. */
export interface SeparationProgress {
  /** Sessão que está separando (ignore eventos de outras). */
  sessionId: string
  stage: SeparationStage
  /** Trecho atual, 1-based; 0 quando a etapa não tem trechos. */
  chunk: number
  /** Total de trechos da etapa (0 quando não se aplica). */
  chunks: number
  /** Tempo decorrido desde o início da separação, em segundos. */
  elapsedSec: number
}

/** Resultado de `separate`; caminhos relativos a `filesDir`. */
export interface SeparateResult {
  /** Um caminho por stem, ex.: `sessions/<id>/stems/vocals.wav`. */
  stems: Record<Stem, string>
  elapsedSec: number
  /** Threads intra-op efetivas da sessão ONNX. */
  threads: number
  /** Cadeia de execution providers aceita (ex.: `NNAPI,XNNPACK,CPU`). */
  provider: string
}

/** Estado nativo da sessão (`native-state.json`) + execução viva. */
export interface SessionStateResult {
  state: 'idle' | 'running' | 'done' | 'error'
  error?: string
  /** true quando esta sessão está separando neste processo. */
  running: boolean
}

/** Opções de `renderMix`. */
export interface RenderMixOptions {
  /** Id da sessão já separada; lê `sessions/<id>/stems/*.wav`. */
  sessionId: string
  /** Ganho por stem, 0..1. */
  gains: Record<Stem, number>
  /** Mute por stem. */
  mutes: Record<Stem, boolean>
  /** Solo por stem. */
  solos: Record<Stem, boolean>
  /** Pan por stem, -1..1. */
  pans: Record<Stem, number>
}

/** Resultado de `renderMix`; `path` é relativo a `filesDir`. */
export interface RenderMixResult {
  /** `sessions/<id>/mix.wav`. */
  path: string
}

/** Opções de `separate`. */
export interface SeparateOptions {
  /** Id da sessão já importada; vira `sessions/<id>`. */
  sessionId: string
  /** Threads intra-op do ONNX (padrão nativo: núcleos limitados a 6). */
  threads?: number
}

/** Contrato do plugin nativo LinhaSeparator. */
export interface LinhaSeparatorPlugin {
  /** Lê o status do modelo em files/models no app. */
  modelStatus(): Promise<ModelStatus>
  /** Lê RAM total, flag low-RAM e núcleos do aparelho. */
  deviceInfo(): Promise<DeviceInfo>
  /** Sonda, valida e copia o áudio escolhido para `files/sessions/<id>`. */
  importAudio(options: ImportAudioOptions): Promise<ImportedAudio>
  /** Baixa (ou retoma) o modelo; emite `downloadProgress`. */
  downloadModel(): Promise<{ path: string; bytes: number }>
  /** Interrompe o download preservando o `.part` para retomar. */
  cancelDownload(): Promise<void>
  /** Apaga o modelo final e qualquer `.part`. */
  deleteModel(): Promise<void>
  /** Separa a sessão no serviço em primeiro plano; emite `progress`. */
  separate(options: SeparateOptions): Promise<SeparateResult>
  /** Pede o cancelamento da separação em curso. */
  cancelSeparation(): Promise<void>
  /** Estado nativo da sessão e se ela está separando agora. */
  sessionState(options: { sessionId: string }): Promise<SessionStateResult>
  /** Soma os stems em `sessions/<id>/mix.wav` com ganho, mute, solo e pan. */
  renderMix(options: RenderMixOptions): Promise<RenderMixResult>
  /** Assina o progresso do download. */
  addListener(
    event: 'downloadProgress',
    listener: (progress: DownloadProgress) => void,
  ): Promise<PluginListenerHandle>
  /** Assina o progresso da separação. */
  addListener(
    event: 'progress',
    listener: (progress: SeparationProgress) => void,
  ): Promise<PluginListenerHandle>
}

/** Plugin nativo LinhaSeparator. */
export const LinhaSeparator = registerPlugin<LinhaSeparatorPlugin>('LinhaSeparator')

/** Formata o status do modelo para a UI (pt-BR). Pura. */
export function formatModelStatus(info: ModelStatus): string {
  return info.present ? 'Modelo pronto' : 'Modelo ainda não baixado'
}

/**
 * Mensagem em pt-BR de uma falha de separação. O nativo manda a razão; quando
 * não há mensagem útil, devolve um texto genérico. Pura.
 */
export function separationErrorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'object' && err !== null) {
    const message = (err as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  } else if (typeof err === 'string' && err) {
    return err
  }
  return 'Falha na separação.'
}

/**
 * true quando a rejeição de `separate` é o cancelamento pedido pelo usuário
 * (`ERR_CANCELLED` no plugin). Pura.
 */
export function isSeparationCancelled(err: unknown): boolean {
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code
    if (typeof code === 'string' && /cancel/i.test(code)) return true
  }
  return /cancel/i.test(separationErrorText(err))
}

/**
 * true quando `separate` rejeitou porque o modelo ainda não foi baixado
 * (`ERR_MODEL` no plugin). Pura.
 */
export function isModelMissing(err: unknown): boolean {
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code
    if (typeof code === 'string' && code === 'ERR_MODEL') return true
  }
  return false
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

/**
 * Assina `progress` e devolve um cancelamento síncrono e idempotente,
 * adequado ao `return` de um `useEffect`.
 */
export function onProgress(
  listener: (progress: SeparationProgress) => void,
): () => void {
  let done = false
  const handle = LinhaSeparator.addListener('progress', listener)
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
