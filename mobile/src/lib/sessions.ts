// Sessões no aparelho: `files/sessions/<id>/session.json` + arquivos da sessão.
// Dono do `session.json` é o JS; o nativo escreve `native-state.json` (Task 9).
// Todos os caminhos são relativos a `filesDir` (Directory.Data), como o plugin espera.

import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { LinhaSeparator } from './native'
import type { Stem } from './stems'

/** Pasta raiz das sessões dentro de `filesDir`. */
export const SESSIONS_DIR = 'sessions'

/** Nome do JSON com os metadados da sessão. */
export const SESSION_FILE = 'session.json'

/** Estados de uma sessão, do import até a separação concluída. */
export type SessionStatus = 'imported' | 'separating' | 'done' | 'error'

/**
 * Metadados persistidos em `sessions/<id>/session.json`.
 * `source`, `stems` e `peaks` são caminhos relativos a `filesDir`.
 */
export interface SessionMeta {
  id: string
  name: string
  source: string
  durationSec: number
  sampleRate: number
  createdAt: number
  status: SessionStatus
  error?: string
  elapsedSec?: number
  stems?: Record<Stem, string>
  peaks?: string
}

/** Estado gravado pelo nativo em `native-state.json` (Task 9). */
export interface NativeSessionState {
  state: 'idle' | 'running' | 'done' | 'error'
  error?: string
  running?: boolean
}

/** Dados necessários para criar uma sessão recém-importada. */
export interface NewSession {
  id: string
  name: string
  source: string
  durationSec: number
  sampleRate: number
  createdAt?: number
}

const STATUSES: readonly SessionStatus[] = ['imported', 'separating', 'done', 'error']

/** Caminho relativo de um arquivo dentro da sessão: `sessions/<id>/<file>`. */
export function sessionPath(id: string, file: string): string {
  return `${SESSIONS_DIR}/${id}/${file}`
}

/** Ordena as sessões da mais nova para a mais antiga, sem mutar a entrada. */
export function sortSessions(sessions: SessionMeta[]): SessionMeta[] {
  return [...sessions].sort((a, b) => b.createdAt - a.createdAt)
}

/** Grava `sessions/<id>/session.json`; cria as pastas que faltarem. */
export async function writeSession(meta: SessionMeta): Promise<void> {
  await Filesystem.writeFile({
    path: sessionPath(meta.id, SESSION_FILE),
    data: JSON.stringify(meta),
    directory: Directory.Data,
    encoding: Encoding.UTF8,
    recursive: true,
  })
}

/** Lê e valida `sessions/<id>/session.json`; `null` quando ausente ou inválido. */
export async function readSession(id: string): Promise<SessionMeta | null> {
  try {
    const { data } = await Filesystem.readFile({
      path: sessionPath(id, SESSION_FILE),
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    })
    if (typeof data !== 'string') return null

    const parsed: unknown = JSON.parse(data)
    if (!isSessionMeta(parsed) || parsed.id !== id) return null
    return parsed
  } catch {
    return null
  }
}

/** Cria e grava uma sessão com `status: 'imported'`. */
export async function createSession(input: NewSession): Promise<SessionMeta> {
  const meta: SessionMeta = {
    id: input.id,
    name: input.name,
    source: input.source,
    durationSec: input.durationSec,
    sampleRate: input.sampleRate,
    createdAt: input.createdAt ?? Date.now(),
    status: 'imported',
  }
  await writeSession(meta)
  return meta
}

/** Lista as sessões válidas, da mais nova para a mais antiga. */
export async function listSessions(): Promise<SessionMeta[]> {
  try {
    const { files } = await Filesystem.readdir({
      path: SESSIONS_DIR,
      directory: Directory.Data,
    })
    const metas = await Promise.all(
      files
        .filter((file) => file.type === 'directory')
        .map((file) => readSession(file.name)),
    )
    return sortSessions(metas.filter((meta): meta is SessionMeta => meta !== null))
  } catch {
    return []
  }
}

/** Apaga a sessão inteira (fonte, stems, peaks e JSONs). */
export async function deleteSession(id: string): Promise<void> {
  await Filesystem.rmdir({
    path: `${SESSIONS_DIR}/${id}`,
    directory: Directory.Data,
    recursive: true,
  })
}

/**
 * Bytes ocupados pela sessão: fonte + stems + peaks.
 * Arquivo ausente conta zero (sessão parcial ou em erro).
 */
export async function storageBytes(session: SessionMeta): Promise<number> {
  const paths = [session.source]
  if (session.stems) paths.push(...Object.values(session.stems))
  if (session.peaks) paths.push(session.peaks)

  let total = 0
  for (const path of paths) {
    try {
      const info = await Filesystem.stat({ path, directory: Directory.Data })
      total += info.size ?? 0
    } catch {
      // arquivo ainda não existe
    }
  }
  return total
}

/**
 * Reconcilia uma sessão `separating` com o estado que o nativo gravou.
 * WebView morto no meio, nativo sem run vivo ou erro → `error`. Nativo
 * concluído → `done`. Sessões em outros estados não são tocadas.
 */
export function reconcile(
  meta: SessionMeta,
  nativeState: NativeSessionState | null,
): SessionMeta {
  if (meta.status !== 'separating') return meta

  if (nativeState === null || (nativeState.state === 'running' && nativeState.running === false)) {
    return { ...meta, status: 'error', error: 'Separação interrompida' }
  }
  if (nativeState.state === 'error') {
    return {
      ...meta,
      status: 'error',
      error: nativeState.error || 'A separação falhou',
    }
  }
  if (nativeState.state === 'done') {
    return { ...meta, status: 'done', error: undefined }
  }
  return meta
}

/**
 * Lê o estado nativo da sessão (`native-state.json`, via plugin) para a
 * reconciliação. Plugin indisponível ou erro de leitura viram `null`.
 */
async function readNativeState(id: string): Promise<NativeSessionState | null> {
  try {
    const state = await LinhaSeparator.sessionState({ sessionId: id })
    return { state: state.state, error: state.error, running: state.running }
  } catch {
    return null
  }
}

/**
 * Reconcilia a sessão com o que o nativo gravou e persiste o resultado.
 *
 * Usada ao listar/reabrir: uma sessão `separating` cujo processo morreu vira
 * `error` ("Separação interrompida"); um `done` no disco vira `done`. Sessões
 * em outros estados não são tocadas — nem reescritas.
 */
export async function reconcileSession(meta: SessionMeta): Promise<SessionMeta> {
  if (meta.status !== 'separating') return meta

  const next = reconcile(meta, await readNativeState(meta.id))
  if (next === meta) return meta
  try {
    await writeSession(next)
  } catch {
    // O status em memória ainda vale para esta listagem.
  }
  return next
}

function isSessionMeta(value: unknown): value is SessionMeta {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    record.id.length > 0 &&
    typeof record.name === 'string' &&
    typeof record.source === 'string' &&
    typeof record.durationSec === 'number' &&
    typeof record.sampleRate === 'number' &&
    typeof record.createdAt === 'number' &&
    typeof record.status === 'string' &&
    STATUSES.includes(record.status as SessionStatus)
  )
}
