import { describe, expect, it } from 'vitest'
import { barsBeatsAt, beatTicks, bpmAt, snapStepAt, tempoPointAt, tempoSegments } from './tempo'

const project = {
  bpm: 120,
  beatsPerBar: 4,
  tempoMap: [
    { id: 'a', time: 0, bpm: 120, beatsPerBar: 4 },
    { id: 'b', time: 4, bpm: 60, beatsPerBar: 4 },
  ],
}

describe('tempo map', () => {
  it('reports the tempo in force at a position', () => {
    expect(bpmAt(project, 0)).toBe(120)
    expect(bpmAt(project, 3.9)).toBe(120)
    expect(bpmAt(project, 4)).toBe(60)
    expect(bpmAt(project, 40)).toBe(60)
  })

  it('falls back to the session tempo before the first marker', () => {
    const late = { bpm: 100, beatsPerBar: 4, tempoMap: [{ id: 'x', time: 6, bpm: 140, beatsPerBar: 3 }] }
    expect(bpmAt(late, 0)).toBe(100)
    expect(bpmAt(late, 6)).toBe(140)
    expect(beatTicks(late, 0, 6)[0].time).toBe(0)
  })

  it('spaces beats by the tempo in force, not by the session tempo', () => {
    const beats = beatTicks(project, 0, 8).filter((b) => !b.bar)
    // 120 BPM => 0.5 s beats until 4 s, then 60 BPM => 1 s beats
    expect(beats.filter((b) => b.time < 4).map((b) => b.time)).toEqual([0.5, 1, 1.5, 2.5, 3, 3.5])
    expect(beats.filter((b) => b.time >= 4).map((b) => b.time)).toEqual([5, 6, 7])
  })

  it('marks the bar lines of each segment', () => {
    const bars = beatTicks(project, 0, 9).filter((b) => b.bar)
    expect(bars.map((b) => b.time)).toEqual([0, 2, 4, 8])
    expect(bars.map((b) => b.barIndex)).toEqual([0, 1, 2, 3])
  })

  it('honours a 3/4 marker', () => {
    const waltz = { bpm: 120, beatsPerBar: 4, tempoMap: [{ id: 'w', time: 0, bpm: 120, beatsPerBar: 3 }] }
    const bars = beatTicks(waltz, 0, 6).filter((b) => b.bar)
    expect(bars.map((b) => b.time)).toEqual([0, 1.5, 3, 4.5])
  })

  it('snaps by the beat or bar in force', () => {
    expect(snapStepAt(project, 1, 'beat')).toBeCloseTo(0.5)
    expect(snapStepAt(project, 5, 'beat')).toBeCloseTo(1)
    expect(snapStepAt(project, 5, 'bar')).toBeCloseTo(4)
    expect(snapStepAt(project, 5, 'off')).toBe(0)
  })

  it('counts bars across a tempo change', () => {
    expect(barsBeatsAt(project, 0)).toBe('1.1.1')
    expect(barsBeatsAt(project, 0.5)).toBe('1.2.1')
    expect(barsBeatsAt(project, 2)).toBe('2.1.1')
    // marker at 4 s starts bar 3, now at 60 BPM
    expect(barsBeatsAt(project, 4)).toBe('3.1.1')
    expect(barsBeatsAt(project, 5)).toBe('3.2.1')
    expect(barsBeatsAt(project, 8)).toBe('4.1.1')
  })

  it('keeps one segment per marker, ending at the next one', () => {
    const segments = tempoSegments(project)
    expect(segments.map((s) => [s.from, s.to])).toEqual([
      [0, 4],
      [4, Infinity],
    ])
  })

  it('names the marker that opened each segment, including the last one', () => {
    expect(tempoSegments(project).map((s) => s.pointId)).toEqual(['a', 'b'])
  })
})

describe('tempoPointAt', () => {
  const marked = {
    bpm: 100,
    beatsPerBar: 4,
    tempoMap: [
      { id: 'zero', time: 0, bpm: 96, beatsPerBar: 4 },
      { id: 'two', time: 12, bpm: 140, beatsPerBar: 4 },
    ],
  }

  it('devolve o marcador vigente para o BPM do campo seguir o playhead', () => {
    expect(tempoPointAt(marked, 0)?.id).toBe('zero')
    expect(tempoPointAt(marked, 11.9)?.id).toBe('zero')
    expect(tempoPointAt(marked, 12)?.id).toBe('two')
    expect(tempoPointAt(marked, 90)?.id).toBe('two')
  })

  it('devolve null antes do primeiro marcador: aí quem manda é a sessão', () => {
    const late = { bpm: 100, beatsPerBar: 4, tempoMap: [{ id: 'x', time: 6, bpm: 140, beatsPerBar: 4 }] }
    expect(tempoPointAt(late, 0)).toBeNull()
    expect(tempoPointAt(late, 5.99)).toBeNull()
    expect(tempoPointAt(late, 6)?.id).toBe('x')
  })

  it('sem marcadores, a sessão responde por tudo', () => {
    expect(tempoPointAt({ bpm: 128, beatsPerBar: 4, tempoMap: [] }, 30)).toBeNull()
  })
})
