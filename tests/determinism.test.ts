import { describe, it, expect } from 'vitest'
import { Rng, hashToUnit } from '../src/engine/rng'
 
describe('Rng determinism', () => {
  it('same seed gives identical sequence', () => {
    const a = new Rng('livermore')
    const b = new Rng('livermore')
    for (let i = 0; i < 1000; i++) expect(a.next()).toBe(b.next())
  })
 
  it('different seeds give different sequences', () => {
    expect(new Rng('a').next()).not.toBe(new Rng('b').next())
  })
 
  it('values stay in [0, 1)', () => {
    const r = new Rng(42)
    for (let i = 0; i < 10000; i++) {
      const v = r.next()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
 
  it('saving and restoring state resumes the exact sequence', () => {
    const r = new Rng(7)
    for (let i = 0; i < 50; i++) r.next()
    const saved = r.getState()
    const expected = Array.from({ length: 20 }, () => r.next())
    const r2 = new Rng(0)
    r2.setState(saved)
    expect(Array.from({ length: 20 }, () => r2.next())).toEqual(expected)
  })
 
  it('normal() has roughly mean 0 and sd 1', () => {
    const r = new Rng('stats')
    const n = 50000
    const xs = Array.from({ length: n }, () => r.normal())
    const mean = xs.reduce((s, x) => s + x, 0) / n
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / n)
    expect(Math.abs(mean)).toBeLessThan(0.02)
    expect(Math.abs(sd - 1)).toBeLessThan(0.02)
  })
 
  it('int() respects inclusive bounds', () => {
    const r = new Rng(3)
    const seen = new Set<number>()
    for (let i = 0; i < 1000; i++) seen.add(r.int(1, 6))
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6])
  })
 
  it('hashToUnit is order-independent and repeatable', () => {
    expect(hashToUnit(1, 10, 20)).toBe(hashToUnit(1, 10, 20))
    expect(hashToUnit(1, 10, 20)).not.toBe(hashToUnit(2, 10, 20))
  })
})
