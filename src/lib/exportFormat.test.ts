import { describe, expect, it } from 'vitest'
import { CONTAINERS, containerAvailable, containerLabel, isLossy, sourceDepthFor } from './exportFormat'

describe('export containers', () => {
  it('labels every container', () => {
    expect(CONTAINERS.map(containerLabel)).toEqual([
      'WAV',
      'FLAC (lossless)',
      'MP3 320k',
      'OGG Vorbis',
    ])
  })

  it('knows which are lossy', () => {
    expect(isLossy('wav')).toBe(false)
    expect(isLossy('flac')).toBe(false)
    expect(isLossy('mp3')).toBe(true)
    expect(isLossy('ogg')).toBe(true)
  })

  it('never hands float to a format that cannot take it', () => {
    expect(sourceDepthFor('wav', '32f')).toBe('24')
    expect(sourceDepthFor('flac', '32f')).toBe('24')
    expect(sourceDepthFor('mp3', '16')).toBe('16')
    expect(sourceDepthFor('ogg', '24')).toBe('24')
  })

  it('requires an encoder for everything except WAV', () => {
    const none = { flac: false, mp3: false, ogg: false }
    expect(containerAvailable('wav', none)).toBe(true)
    expect(containerAvailable('flac', none)).toBe(false)
    expect(containerAvailable('mp3', none)).toBe(false)
    expect(containerAvailable('ogg', { flac: true, mp3: true, ogg: false })).toBe(false)
    expect(containerAvailable('ogg', { flac: true, mp3: true, ogg: true })).toBe(true)
  })
})
