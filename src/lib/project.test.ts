import { describe, expect, it } from 'vitest'
import { emptyProject, newClip, newTrack, projectDuration } from './project'
import { labelForStem, slotForStem, sortStems, STEM_LABEL } from './models'
import type { Track } from '../types'

function trackWith(name: string, clips: Array<[number, number]>): Track {
  const t = newTrack({ name, color: 0, kind: 'stem', source: 'teste' })
  for (const [start, duration] of clips) t.clips.push(newClip('buf', name, start, duration, 1))
  return t
}

describe('projeto', () => {
  it('começa vazio e sem duração', () => {
    const p = emptyProject()
    expect(p.tracks).toHaveLength(0)
    expect(projectDuration(p.tracks)).toBe(0)
  })

  it('mede a duração pelo fim do último clipe, não pelo início', () => {
    const tracks = [trackWith('a', [[0, 4]]), trackWith('b', [[6, 2]])]
    expect(projectDuration(tracks)).toBe(8)
  })

  it('ignora canais sem clipe', () => {
    const tracks = [trackWith('a', [[10, 1]]), trackWith('b', [])]
    expect(projectDuration(tracks)).toBe(11)
  })
})

describe('stems', () => {
  it('dá nome em português a todo stem conhecido', () => {
    for (const key of Object.keys(STEM_LABEL)) {
      expect(labelForStem(key)).toBeTruthy()
      expect(labelForStem(key)).toBe(STEM_LABEL[key])
    }
  })

  it('cai no nome do arquivo quando o stem é desconhecido', () => {
    expect(labelForStem('kazoo')).toBe('Kazoo')
  })

  it('dá cores distintas a stems distintos', () => {
    const slots = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'].map(slotForStem)
    expect(new Set(slots).size).toBe(slots.length)
  })

  it('ordena os canais na ordem musical, não alfabética', () => {
    const sorted = sortStems([{ stem: 'other' }, { stem: 'vocals' }, { stem: 'bass' }])
    expect(sorted.map((s) => s.stem)).toEqual(['vocals', 'bass', 'other'])
  })
})
