/** Default bindings. The user's keymap.json only needs the lines they change. */
export const DEFAULT_KEYMAP: Record<string, string> = {
  play: 'space',
  record: 'r',
  loop: 'l',
  metronome: 'k',
  newTrack: 't',
  split: 's',
  duplicate: 'd',
  marker: 'm',
  punch: 'p',
  punchIn: '[',
  punchOut: ']',
  comp: 'c',
  tempo: 'y',
  midi: 'n',
  close: 'escape',
  save: 'ctrl+s',
  open: 'ctrl+o',
  undo: 'ctrl+z',
  redo: 'ctrl+shift+z',
  remove: 'delete',
  zoomIn: '=',
  zoomOut: '-',
  goStart: 'home',
}

export const ACTION_LABELS: Record<string, string> = {
  play: 'tocar / pausar',
  record: 'gravar',
  loop: 'ligar o loop',
  metronome: 'metrônomo',
  newTrack: 'novo canal',
  split: 'dividir o clipe no playhead',
  duplicate: 'duplicar o canal',
  marker: 'marcador no playhead',
  punch: 'ligar o punch',
  punchIn: 'marcar punch in',
  punchOut: 'marcar punch out',
  comp: 'promover o take selecionado na janela',
  tempo: 'mudança de andamento no playhead',
  midi: 'novo clipe MIDI no canal',
  close: 'fechar painéis',
  save: 'salvar a sessão',
  open: 'abrir uma sessão',
  undo: 'desfazer',
  redo: 'refazer',
  remove: 'apagar o clipe selecionado',
  zoomIn: 'zoom +',
  zoomOut: 'zoom −',
  goStart: 'voltar ao início',
}

/** "Ctrl+Shift+Z" and a keydown event must land on the same string. */
export function keyId(e: KeyboardEvent): string {
  const mods: string[] = []
  if (e.ctrlKey || e.metaKey) mods.push('ctrl')
  if (e.altKey) mods.push('alt')
  if (e.shiftKey) mods.push('shift')
  let key = e.key.toLowerCase()
  if (key === ' ') key = 'space'
  if (key === 'esc') key = 'escape'
  if (key.length > 1 && mods.length === 0 && key.startsWith('arrow')) key = key.slice(5)
  return [...mods, key].join('+')
}

/** Normalise a binding written by hand: "Ctrl + S" -> "ctrl+s". */
export function normalizeBinding(raw: string): string {
  return raw
    .toLowerCase()
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (part === 'ctrl' || part === 'control' || part === 'cmd' || part === 'meta' ? 'ctrl' : part))
    .join('+')
}

/** Pretty form for the shortcuts panel: "ctrl+shift+z" -> "Ctrl ⇧ Z". */
export function prettyBinding(raw: string): string {
  const parts = normalizeBinding(raw).split('+')
  const key = parts.pop() ?? ''
  const mods = parts.map((m) =>
    m === 'ctrl' ? 'Ctrl' : m === 'shift' ? '⇧' : m === 'alt' ? 'Alt' : m,
  )
  const shown =
    key === 'space' ? 'espaço' : key === 'delete' ? 'del' : key === 'home' ? 'home' : key.toUpperCase()
  return [...mods, shown].join(' ')
}

/** A key press that only holds modifiers is not a binding. */
export function isModifierOnly(e: KeyboardEvent): boolean {
  return ['shift', 'control', 'alt', 'meta', 'os'].includes(e.key.toLowerCase())
}

/** The binding a keydown would produce, or null when it is only a modifier. */
export function bindingFromEvent(e: KeyboardEvent): string | null {
  if (isModifierOnly(e)) return null
  return keyId(e)
}

export type AssignResult =
  | { ok: true; keymap: Record<string, string> }
  | { ok: false; conflict: { action: string; label: string } }

/**
 * Put `binding` on `action`, refusing anything already taken. Two actions on
 * the same key would make the first one unreachable, so that is an error, not
 * a silent overwrite.
 */
export function assignBinding(
  keymap: Record<string, string>,
  action: string,
  binding: string,
): AssignResult {
  const next = normalizeBinding(binding)
  if (!next) return { ok: false, conflict: { action, label: ACTION_LABELS[action] ?? action } }
  for (const [other, raw] of Object.entries(keymap)) {
    if (other === action) continue
    if (normalizeBinding(raw) === next) {
      return { ok: false, conflict: { action: other, label: ACTION_LABELS[other] ?? other } }
    }
  }
  return { ok: true, keymap: { ...keymap, [action]: next } }
}

/** Every action that shares a key with another, for a health check. */
export function keymapConflicts(keymap: Record<string, string>): Array<{ key: string; actions: string[] }> {
  const byKey = new Map<string, string[]>()
  for (const [action, raw] of Object.entries(keymap)) {
    const key = normalizeBinding(raw)
    if (!key) continue
    byKey.set(key, [...(byKey.get(key) ?? []), action])
  }
  return [...byKey.entries()]
    .filter(([, actions]) => actions.length > 1)
    .map(([key, actions]) => ({ key, actions }))
}
