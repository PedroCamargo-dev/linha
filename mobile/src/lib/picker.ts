// Seletor de áudio do sistema (SAF no Android).
// Devolve o `content://` escolhido sem ler os bytes (`readData: false`).

import { FilePicker, type PickFilesResult } from '@capawesome/capacitor-file-picker'

/** Arquivo de áudio escolhido pelo usuário. `uri` é `content://` no Android. */
export interface PickedAudio {
  uri: string
  name: string
  size: number
}

/**
 * Abre o seletor filtrado por `audio/*`.
 * `null` quando o usuário cancela ou o provedor não entrega um caminho.
 */
export async function pickAudio(): Promise<PickedAudio | null> {
  let result: PickFilesResult
  try {
    result = await FilePicker.pickFiles({ types: ['audio/*'], readData: false })
  } catch (err) {
    if (isPickCancelled(err)) return null
    throw err
  }

  const file = result.files?.[0]
  if (!file?.path) return null
  return { uri: file.path, name: file.name, size: file.size }
}

/** O plugin nativo rejeita com "pickFiles canceled." quando o usuário desiste. */
function isPickCancelled(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err)
  return /pickFiles canceled|RESULT_CANCELED|USER_CANCEL/i.test(text)
}
