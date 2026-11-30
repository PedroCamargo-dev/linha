// Stems separados pelo modelo (Demucs htdemucs_6s) e sua apresentação na UI mobile.
// Ordem da UI, rótulos em português e cores (chalk sticks) são contrato com os testes.

export type Stem = 'drums' | 'bass' | 'other' | 'vocals' | 'guitar' | 'piano'

/** Ordem de exibição dos stems na interface. */
export const STEM_UI_ORDER: Stem[] = ['vocals', 'drums', 'bass', 'other', 'piano', 'guitar']

/** Rótulo em português de cada stem. */
export const STEM_LABEL: Record<Stem, string> = {
  vocals: 'Vocal',
  drums: 'Bateria',
  bass: 'Baixo',
  other: 'Outros',
  piano: 'Piano',
  guitar: 'Guitarra',
}

/** Cor do chalk stick de cada stem: var(--c1)..var(--c6) na ordem da UI. */
export const STEM_COLOR: Record<Stem, string> = {
  vocals: 'var(--c1)',
  drums: 'var(--c2)',
  bass: 'var(--c3)',
  other: 'var(--c4)',
  piano: 'var(--c5)',
  guitar: 'var(--c6)',
}

const STEMS: readonly string[] = STEM_UI_ORDER

/** Verifica se `value` é um stem conhecido. */
export function isStem(value: string): value is Stem {
  return STEMS.includes(value)
}
