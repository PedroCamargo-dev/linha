import { describe, expect, it } from 'vitest'
import { reaches } from './engine'

const edge = (a: string, b: string): [string, string] => [a, b]

describe('guarda de realimentação dos envios', () => {
  it('recusa um ciclo direto', () => {
    const edges = [edge('a', 'b')]
    // b -> a would close the loop
    expect(reaches('a', 'b', edges)).toBe(true)
  })

  it('recusa um ciclo indireto', () => {
    const edges = [edge('a', 'b'), edge('b', 'c')]
    expect(reaches('a', 'c', edges)).toBe(true)
  })

  it('deixa passar um envio que não fecha ciclo', () => {
    const edges = [edge('a', 'b'), edge('b', 'c')]
    expect(reaches('a', 'd', edges)).toBe(false)
  })

  it('não confunde ramificações com ciclo', () => {
    const edges = [edge('a', 'b'), edge('a', 'c'), edge('c', 'd')]
    expect(reaches('c', 'b', edges)).toBe(false)
  })

  it('termina mesmo com grafo já cíclico', () => {
    const edges = [edge('a', 'b'), edge('b', 'a')]
    expect(reaches('a', 'b', edges)).toBe(true)
  })
})
