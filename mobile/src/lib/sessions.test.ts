import { beforeEach, describe, expect, it, vi } from 'vitest'

// `@capacitor/filesystem` não roda no Node: um mapa em memória imita disco.
const store = vi.hoisted(() => ({
  files: new Map<string, string>(),
  sizes: new Map<string, number>(),
  dirs: new Map<string, string[]>(),
  calls: [] as Array<{ method: string; options: Record<string, unknown> }>,
}))

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    writeFile: vi.fn(async (options: { path: string; data: string }) => {
      store.calls.push({ method: 'writeFile', options })
      store.files.set(options.path, options.data)
      return { uri: `file:///${options.path}` }
    }),
    readFile: vi.fn(async (options: { path: string }) => {
      const data = store.files.get(options.path)
      if (typeof data !== 'string') throw new Error(`File does not exist: ${options.path}`)
      return { data }
    }),
    readdir: vi.fn(async (options: { path: string }) => {
      const entries = store.dirs.get(options.path)
      if (!entries) throw new Error(`Directory does not exist: ${options.path}`)
      return { files: entries.map((name) => ({ name, type: 'directory' })) }
    }),
    rmdir: vi.fn(async (options: { path: string }) => {
      store.calls.push({ method: 'rmdir', options })
    }),
    stat: vi.fn(async (options: { path: string }) => {
      const size = store.sizes.get(options.path)
      if (size === undefined) throw new Error(`File does not exist: ${options.path}`)
      return { size }
    }),
  },
}))

import {
  createSession,
  deleteSession,
  listSessions,
  openSession,
  readSession,
  reconcile,
  sessionPath,
  sortSessions,
  storageBytes,
  writeSession,
  type SessionMeta,
} from './sessions'

function meta(overrides: Partial<SessionMeta> = {}): SessionMeta {
  return {
    id: 'a',
    name: 'Song',
    source: 'sessions/a/source.mp3',
    durationSec: 10,
    sampleRate: 44100,
    createdAt: 1_000,
    status: 'imported',
    ...overrides,
  }
}

beforeEach(() => {
  store.files.clear()
  store.sizes.clear()
  store.dirs.clear()
  store.calls.length = 0
  vi.clearAllMocks()
})

describe('sessionPath', () => {
  it('builds sessions/<id>/<file>', () => {
    expect(sessionPath('abc', 'session.json')).toBe('sessions/abc/session.json')
    expect(sessionPath('abc', 'source.mp3')).toBe('sessions/abc/source.mp3')
    expect(sessionPath('abc', 'stems/drums.wav')).toBe('sessions/abc/stems/drums.wav')
  })
})

describe('sortSessions', () => {
  it('sorts newest first without mutating the input', () => {
    const older = meta({ id: 'old', createdAt: 100 })
    const newer = meta({ id: 'new', createdAt: 300 })
    const middle = meta({ id: 'mid', createdAt: 200 })
    const input = [older, newer, middle]

    const sorted = sortSessions(input)

    expect(sorted.map((s) => s.id)).toEqual(['new', 'mid', 'old'])
    expect(input.map((s) => s.id)).toEqual(['old', 'new', 'mid'])
  })
})

describe('createSession / writeSession / readSession', () => {
  it('writes session.json with status imported and returns the meta', async () => {
    const created = await createSession({
      id: 'abc',
      name: 'Song',
      source: 'sessions/abc/source.mp3',
      durationSec: 10,
      sampleRate: 44100,
      createdAt: 1_234,
    })

    expect(created).toEqual(
      meta({ id: 'abc', source: 'sessions/abc/source.mp3', createdAt: 1_234 }),
    )
    expect(store.calls[0]).toEqual({
      method: 'writeFile',
      options: {
        path: 'sessions/abc/session.json',
        data: JSON.stringify(created),
        directory: 'DATA',
        encoding: 'utf8',
        recursive: true,
      },
    })
    expect(await readSession('abc')).toEqual(created)
  })

  it('defaults createdAt to now', async () => {
    const before = Date.now()
    const created = await createSession({
      id: 'abc',
      name: 'Song',
      source: 'sessions/abc/source.mp3',
      durationSec: 10,
      sampleRate: 44100,
    })
    expect(created.status).toBe('imported')
    expect(created.createdAt).toBeGreaterThanOrEqual(before)
  })

  it('round-trips a full session through writeSession/readSession', async () => {
    const full = meta({
      id: 'full',
      createdAt: 7,
      status: 'done',
      elapsedSec: 42.5,
      threads: 6,
      provider: 'NNAPI,XNNPACK,CPU',
      stems: {
        vocals: 'sessions/full/stems/vocals.wav',
        drums: 'sessions/full/stems/drums.wav',
        bass: 'sessions/full/stems/bass.wav',
        other: 'sessions/full/stems/other.wav',
        piano: 'sessions/full/stems/piano.wav',
        guitar: 'sessions/full/stems/guitar.wav',
      },
      peaks: 'sessions/full/peaks.json',
    })

    await writeSession(full)

    expect(await readSession('full')).toEqual(full)
  })

  it('returns null for a missing or corrupt session.json', async () => {
    expect(await readSession('nope')).toBeNull()

    store.files.set('sessions/broken/session.json', '{not json')
    expect(await readSession('broken')).toBeNull()

    store.files.set('sessions/empty/session.json', JSON.stringify({ name: 'sem id' }))
    expect(await readSession('empty')).toBeNull()
  })
})

describe('listSessions', () => {
  it('lists valid sessions newest first and skips broken json', async () => {
    store.dirs.set('sessions', ['a', 'b', 'c'])
    store.files.set('sessions/a/session.json', JSON.stringify(meta({ id: 'a', createdAt: 100 })))
    store.files.set('sessions/b/session.json', JSON.stringify(meta({ id: 'b', createdAt: 300 })))
    store.files.set('sessions/c/session.json', '{oops')

    const list = await listSessions()

    expect(list.map((s) => s.id)).toEqual(['b', 'a'])
  })

  it('returns an empty list when the sessions dir does not exist', async () => {
    expect(await listSessions()).toEqual([])
  })
})

describe('reconcile', () => {
  it('turns a separating session with a native error into error', async () => {
    const separating = meta({ status: 'separating' })

    const result = reconcile(separating, { state: 'error', error: 'Decodificação falhou' })

    expect(result).toEqual({
      ...separating,
      status: 'error',
      error: 'Decodificação falhou',
    })
    expect(separating.status).toBe('separating')
  })

  it('uses a default message when the native error has none', () => {
    const result = reconcile(meta({ status: 'separating' }), { state: 'error' })
    expect(result.status).toBe('error')
    expect(result.error).toBeTruthy()
  })

  it('turns a separating session without native state into error', () => {
    const result = reconcile(meta({ status: 'separating' }), null)
    expect(result.status).toBe('error')
    expect(result.error).toBeTruthy()
  })

  it('turns a separating session whose native run is gone into error', () => {
    const result = reconcile(meta({ status: 'separating' }), { state: 'running', running: false })
    expect(result.status).toBe('error')
  })

  it('treats idle with no running job as interrupted', () => {
    const result = reconcile(meta({ status: 'separating' }), { state: 'idle', running: false })
    expect(result.status).toBe('error')
    expect(result.error).toBe('Separação interrompida')
  })

  it('keeps a session that is really running as separating', () => {
    const separating = meta({ status: 'separating' })
    expect(reconcile(separating, { state: 'running', running: true })).toBe(separating)
  })

  it('marks a separating session as done when native finished', () => {
    const result = reconcile(meta({ status: 'separating' }), { state: 'done', running: false })
    expect(result.status).toBe('done')
    expect(result.error).toBeUndefined()
    expect(result.stems).toEqual({
      vocals: 'sessions/a/stems/vocals.wav',
      drums: 'sessions/a/stems/drums.wav',
      bass: 'sessions/a/stems/bass.wav',
      other: 'sessions/a/stems/other.wav',
      piano: 'sessions/a/stems/piano.wav',
      guitar: 'sessions/a/stems/guitar.wav',
    })
    expect(result.peaks).toBe('sessions/a/peaks.json')
  })

  it('does not touch sessions that are not separating', () => {
    const imported = meta({ status: 'imported' })
    expect(reconcile(imported, { state: 'error', error: 'x' })).toBe(imported)
  })
})

describe('storageBytes', () => {
  it('sums source + six stems + peaks', async () => {
    const session = meta({
      id: 's',
      source: 'sessions/s/source.mp3',
      stems: {
        vocals: 'sessions/s/stems/vocals.wav',
        drums: 'sessions/s/stems/drums.wav',
        bass: 'sessions/s/stems/bass.wav',
        other: 'sessions/s/stems/other.wav',
        piano: 'sessions/s/stems/piano.wav',
        guitar: 'sessions/s/stems/guitar.wav',
      },
      peaks: 'sessions/s/peaks.json',
    })
    store.sizes.set('sessions/s/source.mp3', 1_000)
    store.sizes.set('sessions/s/stems/vocals.wav', 2_000)
    store.sizes.set('sessions/s/stems/drums.wav', 3_000)
    store.sizes.set('sessions/s/stems/bass.wav', 4_000)
    store.sizes.set('sessions/s/stems/other.wav', 5_000)
    store.sizes.set('sessions/s/stems/piano.wav', 6_000)
    store.sizes.set('sessions/s/stems/guitar.wav', 7_000)
    store.sizes.set('sessions/s/peaks.json', 40)

    expect(await storageBytes(session)).toBe(28_040)
  })

  it('counts a missing file as zero', async () => {
    const session = meta({ id: 's' })
    expect(await storageBytes(session)).toBe(0)
  })

  it('counts canonical stems for a done session without explicit paths', async () => {
    store.sizes.set('sessions/d/source.mp3', 100)
    store.sizes.set('sessions/d/stems/vocals.wav', 10)
    store.sizes.set('sessions/d/stems/piano.wav', 5)
    store.sizes.set('sessions/d/peaks.json', 2)

    const session = meta({ id: 'd', status: 'done', source: 'sessions/d/source.mp3' })

    expect(await storageBytes(session)).toBe(117)
  })

  it('counts the rendered mix.wav when it exists', async () => {
    store.sizes.set('sessions/m/source.mp3', 100)
    store.sizes.set('sessions/m/peaks.json', 2)
    store.sizes.set('sessions/m/mix.wav', 300)

    const session = meta({ id: 'm', status: 'done', source: 'sessions/m/source.mp3' })

    expect(await storageBytes(session)).toBe(402)
  })
})

describe('done sessions without stems/peaks', () => {
  it('derives the canonical paths when reading session.json', async () => {
    store.files.set(
      'sessions/x/session.json',
      JSON.stringify(meta({ id: 'x', status: 'done', createdAt: 5 })),
    )

    const opened = await readSession('x')

    expect(opened?.stems).toEqual({
      vocals: 'sessions/x/stems/vocals.wav',
      drums: 'sessions/x/stems/drums.wav',
      bass: 'sessions/x/stems/bass.wav',
      other: 'sessions/x/stems/other.wav',
      piano: 'sessions/x/stems/piano.wav',
      guitar: 'sessions/x/stems/guitar.wav',
    })
    expect(opened?.peaks).toBe('sessions/x/peaks.json')
  })

  it('lists a done session with the canonical paths too', async () => {
    store.dirs.set('sessions', ['x'])
    store.files.set(
      'sessions/x/session.json',
      JSON.stringify(meta({ id: 'x', status: 'done', createdAt: 5 })),
    )

    const list = await listSessions()

    expect(list).toHaveLength(1)
    expect(list[0].peaks).toBe('sessions/x/peaks.json')
    expect(list[0].stems?.piano).toBe('sessions/x/stems/piano.wav')
  })

  it('openSession returns a done session ready to open', async () => {
    store.files.set(
      'sessions/x/session.json',
      JSON.stringify(meta({ id: 'x', status: 'done', createdAt: 5 })),
    )

    const opened = await openSession('x')

    expect(opened?.status).toBe('done')
    expect(opened?.stems?.guitar).toBe('sessions/x/stems/guitar.wav')
    expect(opened?.peaks).toBe('sessions/x/peaks.json')
  })

  it('openSession returns null for an unknown session', async () => {
    expect(await openSession('nope')).toBeNull()
  })
})

describe('deleteSession', () => {
  it('removes the whole session directory recursively', async () => {
    await deleteSession('abc')

    expect(store.calls).toEqual([
      {
        method: 'rmdir',
        options: { path: 'sessions/abc', directory: 'DATA', recursive: true },
      },
    ])
  })

  it('rejects an empty id before touching the sessions root', async () => {
    await expect(deleteSession('')).rejects.toThrow('Id de sessão inválido')
    await expect(deleteSession('   ')).rejects.toThrow('Id de sessão inválido')
    expect(store.calls).toEqual([])
  })
})
