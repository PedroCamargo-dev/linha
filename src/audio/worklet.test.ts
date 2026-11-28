import { describe, expect, it } from 'vitest'
import { CAPTURE_PROCESSOR } from './engine'
import { SIDECHAIN_PROCESSOR } from '../lib/sidechain'

/** Text of `process(inputs, outputs, params) { ... }`, braces balanced. */
function processBody(source: string): string {
  const start = source.indexOf('process(')
  if (start < 0) throw new Error('no process() in processor')
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, i)
    }
  }
  throw new Error('unbalanced process()')
}

const ALLOCATIONS = [
  /\bnew\s+[A-Z]/,
  /\[\s*\]/,
  /\{\s*\}/,
  /\.map\(/,
  /\.filter\(/,
  /\.slice\(/,
  /\.concat\(/,
  /Array\.from/,
  /JSON\./,
  /Object\.(keys|values|entries|assign)/,
  /\.push\(/,
]

describe('audio worklet hot paths', () => {
  it('sidechain process() does not allocate', () => {
    const body = processBody(SIDECHAIN_PROCESSOR)
    for (const re of ALLOCATIONS) expect(body).not.toMatch(re)
    // metering reuses one message object instead of building one per report
    expect(SIDECHAIN_PROCESSOR).toContain("this.msg = { t: 'gr', db: 0 }")
    expect(body).toMatch(/postMessage\(this\.msg\)/)
  })

  it('capture process() writes into a preallocated buffer', () => {
    const body = processBody(CAPTURE_PROCESSOR)
    for (const re of ALLOCATIONS) expect(body).not.toMatch(re)
    expect(body).toContain('this.batch.set(')
    expect(body).toContain('ch.subarray(')
    // the only allocation happens on flush, when the batch is full
    expect(CAPTURE_PROCESSOR).toMatch(/if \(this\.fill === this\.batch\.length\) this\.flush\(\)/)
  })

  it('detects an allocation when one is introduced', () => {
    const bad = `class X { process(i) { const a = []; a.push(1); return true } }`
    const body = processBody(bad)
    expect(ALLOCATIONS.some((re) => re.test(body))).toBe(true)
  })
})
