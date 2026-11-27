export type ModelBackend = 'demucs' | 'as'

export type ModelDef = {
  /** namespaced id understood by the main process */
  id: string
  label: string
  backend: ModelBackend
  /** what it produces, as audio-separator/demucs name them */
  stems: string[]
  group: 'base' | 'drums' | 'vocal' | 'other'
  note?: string
}

/** Models verified against the installed registries (demucs 4.1, audio-separator 0.48). */
export const MODELS: ModelDef[] = [
  {
    id: 'demucs:htdemucs_6s',
    label: 'Demucs 6s — 6 stems',
    backend: 'demucs',
    stems: ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'],
    group: 'base',
    note: 'o mais equilibrado em CPU',
  },
  {
    id: 'demucs:htdemucs',
    label: 'Demucs — 4 stems',
    backend: 'demucs',
    stems: ['vocals', 'drums', 'bass', 'other'],
    group: 'base',
    note: 'mais rápido',
  },
  {
    id: 'demucs:htdemucs_ft',
    label: 'Demucs ft — 4 stems, refinado',
    backend: 'demucs',
    stems: ['vocals', 'drums', 'bass', 'other'],
    group: 'base',
    note: 'mais lento, um pouco melhor',
  },
  {
    id: 'as:MDX23C-DrumSep-aufr33-jarredou.ckpt',
    label: 'DrumSep — bateria em 6 peças',
    backend: 'as',
    stems: ['kick', 'snare', 'toms', 'hh', 'ride', 'crash'],
    group: 'drums',
    note: 'roda em cima do canal de bateria',
  },
  {
    id: 'as:UVR-BVE-4B_SN-44100-2.pth',
    label: 'BVE — back-vocal / instrumental',
    backend: 'as',
    stems: ['vocals', 'instrumental'],
    group: 'vocal',
    note: 'extrai a camada de vozes de apoio da mixagem',
  },
  {
    id: 'as:mel_band_roformer_karaoke_gabox_v2.ckpt',
    label: 'Karaokê RoFormer — vocal / instrumental',
    backend: 'as',
    stems: ['vocals', 'instrumental'],
    group: 'vocal',
    note: 'separa o vocal principal do resto',
  },
  {
    id: 'as:UVR_MDXNET_KARA_2.onnx',
    label: 'Karaokê MDX 2 — vocal / instrumental',
    backend: 'as',
    stems: ['vocals', 'instrumental'],
    group: 'vocal',
    note: 'alternativa mais leve',
  },
]

export function modelById(id: string): ModelDef | undefined {
  return MODELS.find((m) => m.id === id)
}

export function modelsFor(backend: ModelBackend | undefined): ModelDef[] {
  if (!backend) return MODELS
  return MODELS.filter((m) => m.backend === backend)
}

export const STEM_LABEL: Record<string, string> = {
  vocals: 'Vocal',
  lead_vocals: 'Vocal',
  backing_vocals: 'Back-vocal',
  instrumental: 'Instrumental',
  drums: 'Bateria',
  kick: 'Bumbo',
  snare: 'Caixa',
  toms: 'Tons',
  hh: 'Hi-hat',
  ride: 'Ataque',
  crash: 'Prato',
  bass: 'Baixo',
  guitar: 'Guitarra',
  piano: 'Piano',
  other: 'Outros',
}

const STEM_SLOT: Record<string, number> = {
  vocals: 0,
  lead_vocals: 0,
  backing_vocals: 6,
  drums: 1,
  kick: 7,
  snare: 8,
  toms: 9,
  hh: 10,
  ride: 11,
  crash: 12,
  bass: 2,
  guitar: 5,
  piano: 4,
  other: 3,
  instrumental: 3,
}

export function labelForStem(stem: string, fallback?: string): string {
  return STEM_LABEL[stem] ?? fallback ?? stem.charAt(0).toUpperCase() + stem.slice(1)
}

export function slotForStem(stem: string): number {
  return STEM_SLOT[stem] ?? 3
}

/** Ordered recipes, most requested first. */
export type RecipeId = 'moises' | 'seis' | 'drumsep' | 'modelo'

export const RECIPES: Array<{
  id: RecipeId
  title: string
  detail: string
  stems: string
  cost: string
}> = [
  {
    id: 'moises',
    title: 'Voz separada',
    detail: 'vocal lead e back-vocal em canais próprios, mais guitarra, piano, baixo, bateria e outros',
    stems: '7 canais',
    cost: '≈ 3× a duração da música em CPU',
  },
  {
    id: 'seis',
    title: 'Seis stems',
    detail: 'vocal · guitarra · piano · baixo · bateria · outros, sem mexer no vocal',
    stems: '6 canais',
    cost: '≈ 1,2× a duração',
  },
  {
    id: 'drumsep',
    title: 'Bateria em peças',
    detail: 'os seis stems e a bateria aberta em bumbo, caixa, tons, hi-hat, ataque e prato',
    stems: '11 canais',
    cost: '≈ 5× a duração',
  },
  {
    id: 'modelo',
    title: 'Um modelo só',
    detail: 'escolha o modelo e receba o que ele produzir',
    stems: '2–6 canais',
    cost: 'depende do modelo',
  },
]

export const KARAOKE_MODEL = 'as:mel_band_roformer_karaoke_gabox_v2.ckpt'
export const BACKVOCAL_MODEL = 'as:UVR-BVE-4B_SN-44100-2.pth'
export const DRUMSEP_MODEL = 'as:MDX23C-DrumSep-aufr33-jarredou.ckpt'

const STEM_ORDER = [
  'lead_vocals',
  'vocals',
  'backing_vocals',
  'instrumental',
  'drums',
  'kick',
  'snare',
  'toms',
  'hh',
  'ride',
  'crash',
  'bass',
  'guitar',
  'piano',
  'other',
]

/** Channels land in a musical order, not in whatever order the model wrote files. */
export function sortStems<T extends { stem: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const ia = STEM_ORDER.indexOf(a.stem)
    const ib = STEM_ORDER.indexOf(b.stem)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })
}
