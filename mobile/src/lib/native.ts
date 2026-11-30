// Wrapper TS do plugin nativo Capacitor `LinhaSeparator`.
// `Stem` vive em ./stems (fonte canônica); aqui só reexportamos, nunca redefinimos.

import { registerPlugin } from '@capacitor/core'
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

/** Contrato do plugin nativo LinhaSeparator. */
export interface LinhaSeparatorPlugin {
  /** Lê o status do modelo em files/models no app. */
  modelStatus(): Promise<ModelStatus>
}

/** Plugin nativo LinhaSeparator. */
export const LinhaSeparator = registerPlugin<LinhaSeparatorPlugin>('LinhaSeparator')

/** Formata o status do modelo para a UI (pt-BR). Pura. */
export function formatModelStatus(info: ModelStatus): string {
  return info.present ? 'Modelo pronto' : 'Modelo ainda não baixado'
}
