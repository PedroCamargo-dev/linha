import { beforeEach, describe, expect, it, vi } from 'vitest'

// `@capacitor/filesystem`, `@capacitor/share` e o plugin nativo não rodam no
// Node: mocks registram as chamadas e imitam o disco/menu de compartilhamento.
const store = vi.hoisted(() => ({
  files: new Map<string, string>(),
  calls: [] as Array<{ method: string; options: Record<string, unknown> }>,
  reads: [] as Array<Record<string, unknown>>,
  renders: [] as Array<Record<string, unknown>>,
}))

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: vi.fn(async (options: { path: string }) => {
      store.reads.push(options)
      const data = store.files.get(options.path)
      if (typeof data !== 'string') throw new Error(`File does not exist: ${options.path}`)
      return { data }
    }),
    getUri: vi.fn(async (options: { path: string; directory?: string }) => {
      store.calls.push({ method: 'getUri', options })
      return { uri: `file:///data/user/0/app.linha.mobile/files/${options.path}` }
    }),
  },
}))

vi.mock('@capacitor/share', () => ({
  Share: {
    share: vi.fn(async (options: Record<string, unknown>) => {
      store.calls.push({ method: 'share', options })
      return { activityType: 'android' }
    }),
  },
}))

vi.mock('./native', () => ({
  LinhaSeparator: {
    renderMix: vi.fn(async (options: Record<string, unknown>) => {
      store.renders.push(options)
      return { path: `sessions/${String(options.sessionId)}/mix.wav` }
    }),
  },
}))

import type { StemState } from './mix'
import { readPeaks } from './sessions'
import { isShareCancelled, shareMix, shareStem, waveformBuckets } from './share'
import { STEM_UI_ORDER } from './stems'

const FILE_ROOT = 'file:///data/user/0/app.linha.mobile/files'

beforeEach(() => {
  store.files.clear()
  store.calls.length = 0
  store.reads.length = 0
  store.renders.length = 0
  vi.clearAllMocks()
})

describe('waveformBuckets', () => {
  it('aggregates 100 peaks into 50 buckets (min of mins, max of maxes)', () => {
    const peaks: Array<[number, number]> = Array.from({ length: 100 }, (_, index) => [
      -1 + index / 100,
      index / 100,
    ])

    const buckets = waveformBuckets(peaks, 50)

    expect(buckets).toHaveLength(50)
    expect(buckets[0]?.[0]).toBe(-1)
    expect(buckets[0]?.[1]).toBeCloseTo(0.01)
    expect(buckets[49]?.[0]).toBeCloseTo(-0.02)
    expect(buckets[49]?.[1]).toBeCloseTo(0.99)
  })

  it('returns a flat line for an empty waveform', () => {
    expect(waveformBuckets([], 50)).toEqual(Array.from({ length: 50 }, () => [0, 0]))
  })

  it('duplicates the nearest peak when asked for more buckets than peaks', () => {
    const buckets = waveformBuckets(
      [
        [-0.5, 0.5],
        [0, 0.25],
        [-0.25, 0.75],
      ],
      5,
    )

    expect(buckets).toHaveLength(5)
    expect(buckets[0]).toEqual([-0.5, 0.5])
    expect(buckets[4]).toEqual([-0.25, 0.75])
  })

  it('returns an empty list for a zero or negative width', () => {
    expect(waveformBuckets([[-1, 1]], 0)).toEqual([])
    expect(waveformBuckets([[-1, 1]], -3)).toEqual([])
  })
})

describe('shareStem', () => {
  it('resolves the stem and shares it with the given title', async () => {
    await shareStem('abc', 'vocals', 'Vocal — Smoke')

    expect(store.calls).toEqual([
      {
        method: 'getUri',
        options: { path: 'sessions/abc/stems/vocals.wav', directory: 'DATA' },
      },
      {
        method: 'share',
        options: {
          title: 'Vocal — Smoke',
          url: `${FILE_ROOT}/sessions/abc/stems/vocals.wav`,
        },
      },
    ])
  })

  it('defaults the title to the pt-BR stem label', async () => {
    await shareStem('abc', 'drums')

    expect(store.calls[1]).toEqual({
      method: 'share',
      options: {
        title: 'Bateria',
        url: `${FILE_ROOT}/sessions/abc/stems/drums.wav`,
      },
    })
  })
})

describe('shareMix', () => {
  it('renders the current mix, resolves mix.wav and shares it', async () => {
    const states: StemState[] = [
      { stem: 'vocals', volume: 0.8, mute: false, solo: true, pan: -0.5 },
      { stem: 'drums', volume: 1, mute: false, solo: false, pan: 0 },
      { stem: 'bass', volume: 0.5, mute: true, solo: false, pan: 0.25 },
      { stem: 'other', volume: 1, mute: false, solo: false, pan: 0 },
      { stem: 'piano', volume: 0.7, mute: false, solo: false, pan: 0.5 },
      { stem: 'guitar', volume: 0.9, mute: false, solo: false, pan: -1 },
    ]

    await shareMix('abc', states)

    expect(store.renders).toEqual([
      {
        sessionId: 'abc',
        gains: { vocals: 0.8, drums: 1, bass: 0.5, other: 1, piano: 0.7, guitar: 0.9 },
        mutes: { vocals: false, drums: false, bass: true, other: false, piano: false, guitar: false },
        solos: { vocals: true, drums: false, bass: false, other: false, piano: false, guitar: false },
        pans: { vocals: -0.5, drums: 0, bass: 0.25, other: 0, piano: 0.5, guitar: -1 },
      },
    ])
    expect(store.calls).toEqual([
      {
        method: 'getUri',
        options: { path: 'sessions/abc/mix.wav', directory: 'DATA' },
      },
      {
        method: 'share',
        options: {
          title: 'Mixagem',
          url: `${FILE_ROOT}/sessions/abc/mix.wav`,
        },
      },
    ])
  })
})

describe('isShareCancelled', () => {
  it('treats the share-sheet dismissal as a cancellation, not an error', () => {
    expect(isShareCancelled(new Error('Share canceled'))).toBe(true)
    expect(isShareCancelled({ message: 'Share canceled' })).toBe(true)
    expect(isShareCancelled('Share canceled')).toBe(true)
  })

  it('does not swallow real failures', () => {
    expect(isShareCancelled(new Error('Failed to find configured root'))).toBe(false)
    expect(isShareCancelled(undefined)).toBe(false)
  })
})

describe('readPeaks', () => {  it('reads peaks.json and returns the six stems, keeping the partial last bucket', async () => {
    store.files.set(
      'sessions/abc/peaks.json',
      JSON.stringify({
        vocals: [
          [-0.5, 0.5],
          [0, 0.1],
        ],
        drums: [[-1, 1]],
        other: 'não é uma lista',
        piano: [
          [0, 'x'],
          [-0.2, 0.3],
        ],
        guitar: [[0.4, 0.6]],
      }),
    )

    const peaks = await readPeaks('abc')

    expect(store.reads[0]).toEqual({
      path: 'sessions/abc/peaks.json',
      directory: 'DATA',
      encoding: 'utf8',
    })
    expect(peaks.vocals).toEqual([
      [-0.5, 0.5],
      [0, 0.1],
    ])
    expect(peaks.drums).toEqual([[-1, 1]])
    expect(peaks.piano).toEqual([[-0.2, 0.3]])
    expect(peaks.guitar).toEqual([[0.4, 0.6]])
    expect(peaks.bass).toEqual([])
    expect(peaks.other).toEqual([])
    expect(Object.keys(peaks).sort()).toEqual([...STEM_UI_ORDER].sort())
  })

  it('returns six empty arrays when peaks.json is missing or corrupt', async () => {
    const missing = await readPeaks('nope')
    for (const stem of STEM_UI_ORDER) expect(missing[stem]).toEqual([])

    store.files.set('sessions/broken/peaks.json', '{not json')
    const broken = await readPeaks('broken')
    expect(Object.keys(broken).sort()).toEqual([...STEM_UI_ORDER].sort())
    for (const stem of STEM_UI_ORDER) expect(broken[stem]).toEqual([])
  })
})
