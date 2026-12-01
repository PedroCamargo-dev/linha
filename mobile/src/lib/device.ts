// Política de aparelho e métricas da separação para a UI mobile.
//
// `ActivityManager.totalMem` reporta menos que o GB de marketing (um aparelho
// de 6 GB fica por volta de 5,1–5,4 GiB), então os limites são em GiB.
// Abaixo de 3,5 GiB a separação é bloqueada; em 4 GB o app avisa que ela pode
// falhar por memória; importar e ouvir continuam permitidos nos dois casos.

/** Fonte única do `formatBytes`; reexportado para as telas de diagnóstico. */
export { formatBytes } from './format'

/** Versão exibida em Diagnóstico/Sobre; espelha o `versionName` do APK. */
export const APP_VERSION = '0.3.0'

/** Um gibibyte em bytes (1024³). */
export const GIB = 1024 ** 3

/** Abaixo disto (3,5 GiB) a separação não pode começar. */
const BLOCKED_BELOW_BYTES = 3.5 * GIB

/** Abaixo disto (5,0 GiB) a separação pede confirmação. */
const WARN_BELOW_BYTES = 5 * GIB

/** Taxa de amostragem usada no cálculo de trechos (44,1 kHz). */
const SAMPLE_RATE = 44_100

/** Passo entre trechos do SeparatorCore, em amostras (7,8 s com 25% de sobreposição). */
const STRIDE_SAMPLES = 257_985

/** Classificação do aparelho para o portão de memória. */
export type DeviceClass = 'ok' | 'warn' | 'blocked'

/** Teto de threads do ONNX (espelha `OnnxInfer.MAX_THREADS` no Kotlin). */
export const MAX_ONNX_THREADS = 6

/**
 * EPs do ONNX configurados por padrão. NNAPI e XNNPACK ficam desligados:
 * no AVD o NNAPI cai no driver de referência (≈4x mais lento) e o XNNPACK
 * estoura a memória de 6 GB (ver `docs/apk-validation.md`).
 */
export const ONNX_PROVIDER_LABEL = 'CPU'

/**
 * Threads intra-op do ONNX para [cores] núcleos: `cores` limitado a 1..6,
 * porque acima de 6 os little cores atrapalham. Pura.
 */
export function onnxThreads(cores: number): number {
  if (!Number.isFinite(cores) || cores < 1) return 1
  return Math.min(Math.max(Math.floor(cores), 1), MAX_ONNX_THREADS)
}

/**
 * Classifica o aparelho pela RAM total em bytes.
 * `< 3,5 GiB` → `blocked`; `< 5,0 GiB` → `warn`; caso contrário → `ok`. Pura.
 */
export function classifyDevice(totalRamBytes: number): DeviceClass {
  if (totalRamBytes < BLOCKED_BELOW_BYTES) return 'blocked'
  if (totalRamBytes < WARN_BELOW_BYTES) return 'warn'
  return 'ok'
}

/**
 * RAM total arredondada para o GB de marketing (`4 GiB` → `4`).
 * `0`/inválido fica `0`. Pura.
 */
export function deviceGb(totalRamBytes: number): number {
  if (!Number.isFinite(totalRamBytes) || totalRamBytes <= 0) return 0
  return Math.max(1, Math.round(totalRamBytes / GIB))
}

/**
 * Chip de aviso da Home: `"4 GB · separação pode falhar"` em `warn`,
 * `"3 GB · separação indisponível"` em `blocked`, `null` quando `ok`. Pura.
 */
export function deviceNotice(totalRamBytes: number): string | null {
  switch (classifyDevice(totalRamBytes)) {
    case 'blocked':
      return `${deviceGb(totalRamBytes)} GB · separação indisponível`
    case 'warn':
      return `${deviceGb(totalRamBytes)} GB · separação pode falhar`
    default:
      return null
  }
}

/**
 * Trechos que a separação percorre para `durationSec` de áudio a 44,1 kHz:
 * `max(1, ceil(durationSec * 44100 / 257985))`. Pura.
 */
export function chunkCount(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 1
  return Math.max(1, Math.ceil((durationSec * SAMPLE_RATE) / STRIDE_SAMPLES))
}

/** Tempo médio por trecho da separação (`elapsedSec / chunkCount`). Pura. */
export function secondsPerChunk(elapsedSec: number, durationSec: number): number {
  if (!Number.isFinite(elapsedSec) || elapsedSec < 0) return 0
  return elapsedSec / chunkCount(durationSec)
}
