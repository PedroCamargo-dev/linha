import { describe, expect, it } from 'vitest'
import {
  APP_VERSION,
  chunkCount,
  classifyDevice,
  deviceGb,
  deviceNotice,
  formatBytes,
  onnxThreads,
  secondsPerChunk,
} from './device'

const GIB = 1024 ** 3

describe('classifyDevice', () => {
  it('blocks a 3 GB aparelho (abaixo de 3,5 GiB)', () => {
    expect(classifyDevice(3 * GIB)).toBe('blocked')
    expect(classifyDevice(3.4 * GIB)).toBe('blocked')
  })

  it('avisa em 4 GB (entre 3,5 e 5 GiB)', () => {
    expect(classifyDevice(4 * GIB)).toBe('warn')
    expect(classifyDevice(3.5 * GIB)).toBe('warn')
    expect(classifyDevice(4.9 * GIB)).toBe('warn')
  })

  it('libera em 6 GB (reportado por volta de 5,1–5,4 GiB)', () => {
    expect(classifyDevice(6 * GIB)).toBe('ok')
    expect(classifyDevice(5.1 * GIB)).toBe('ok')
    expect(classifyDevice(5.4 * GIB)).toBe('ok')
  })
})

describe('deviceGb', () => {
  it('arredonda a RAM em GiB para o GB de marketing', () => {
    expect(deviceGb(3 * GIB)).toBe(3)
    expect(deviceGb(4 * GIB)).toBe(4)
    expect(deviceGb(5.4 * GIB)).toBe(5)
    expect(deviceGb(3.7 * GIB)).toBe(4)
  })
})

describe('deviceNotice', () => {
  it('mostra o aviso de 4 GB e nada quando o aparelho é ok', () => {
    expect(deviceNotice(4 * GIB)).toBe('4 GB · separação pode falhar')
    expect(deviceNotice(3 * GIB)).toBe('3 GB · separação indisponível')
    expect(deviceNotice(6 * GIB)).toBeNull()
  })
})

describe('formatBytes (reexportado de format.ts)', () => {
  it('formata 136.428.532 bytes como 136,4 MB', () => {
    expect(formatBytes(136_428_532)).toBe('136,4 MB')
  })

  it('formata zero como 0 B', () => {
    expect(formatBytes(0)).toBe('0 B')
  })
})

describe('chunkCount', () => {
  it('usa o passo de 257.985 amostras a 44,1 kHz', () => {
    expect(chunkCount(0)).toBe(1)
    expect(chunkCount(5.85)).toBe(1)
    expect(chunkCount(10)).toBe(2)
    expect(chunkCount(180)).toBe(31)
  })
})

describe('secondsPerChunk', () => {
  it('divide o tempo total pelo número de trechos', () => {
    expect(secondsPerChunk(12, 10)).toBe(6)
    expect(secondsPerChunk(0, 10)).toBe(0)
  })
})

describe('onnxThreads', () => {
  it('limita os núcleos a 1..6 (little cores atrapalham)', () => {
    expect(onnxThreads(8)).toBe(6)
    expect(onnxThreads(6)).toBe(6)
    expect(onnxThreads(4)).toBe(4)
    expect(onnxThreads(2.7)).toBe(2)
  })

  it('nunca devolve menos de uma thread, mesmo sem núcleos', () => {
    expect(onnxThreads(0)).toBe(1)
    expect(onnxThreads(-3)).toBe(1)
    expect(onnxThreads(Number.NaN)).toBe(1)
  })
})

describe('APP_VERSION', () => {
  it('é a versão do APK v1', () => {
    expect(APP_VERSION).toBe('0.3.0')
  })
})
