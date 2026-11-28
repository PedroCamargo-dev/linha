import { describe, expect, it } from 'vitest'
import {
  assignBinding,
  bindingFromEvent,
  DEFAULT_KEYMAP,
  isModifierOnly,
  keyId,
  keymapConflicts,
  normalizeBinding,
  prettyBinding,
} from './keymap'

const event = (patch: Partial<KeyboardEvent>) =>
  ({
    key: 'j',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...patch,
  }) as KeyboardEvent

describe('keymap assignment', () => {
  it('accepts a key nobody uses', () => {
    const res = assignBinding(DEFAULT_KEYMAP, 'split', 'j')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.keymap.split).toBe('j')
  })

  it('refuses a key already taken and names the other action', () => {
    const res = assignBinding(DEFAULT_KEYMAP, 'record', 's')
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.conflict.action).toBe('split')
      expect(res.conflict.label).toContain('dividir')
    }
  })

  it('lets an action keep its own key', () => {
    const res = assignBinding(DEFAULT_KEYMAP, 'split', 's')
    expect(res.ok).toBe(true)
  })

  it('treats Ctrl+S and "Ctrl + S" as the same binding', () => {
    const res = assignBinding(DEFAULT_KEYMAP, 'open', 'Ctrl + S')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.conflict.action).toBe('save')
  })

  it('does not confuse a plain key with the same key plus a modifier', () => {
    const res = assignBinding(DEFAULT_KEYMAP, 'record', 'ctrl+r')
    expect(res.ok).toBe(true)
  })

  it('ignores modifier-only presses', () => {
    expect(isModifierOnly(event({ key: 'Shift' }))).toBe(true)
    expect(isModifierOnly(event({ key: 'j' }))).toBe(false)
    expect(bindingFromEvent(event({ key: 'Shift' }))).toBeNull()
    expect(bindingFromEvent(event({ key: 's', shiftKey: true }))).toBe('shift+s')
  })

  it('builds the same string the runtime looks up', () => {
    expect(keyId(event({ key: ' ', }))).toBe('space')
    expect(keyId(event({ key: 'S', ctrlKey: true }))).toBe('ctrl+s')
    expect(normalizeBinding('Ctrl+Shift+Z')).toBe(keyId(event({ key: 'z', ctrlKey: true, shiftKey: true })))
    expect(prettyBinding('ctrl+shift+z')).toBe('Ctrl ⇧ Z')
  })

  it('reports duplicates that already exist in a map', () => {
    const bad = { ...DEFAULT_KEYMAP, duplicate: 's' }
    const conflicts = keymapConflicts(bad)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].key).toBe('s')
    expect(conflicts[0].actions.sort()).toEqual(['duplicate', 'split'])
    expect(keymapConflicts(DEFAULT_KEYMAP)).toEqual([])
  })
})
