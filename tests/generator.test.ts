import { describe, it, expect } from 'vitest'
import { generateStocks } from '../src/engine/market/generator'
import { SECTORS } from '../src/engine/market/types'
 
describe('generateStocks', () => {
  it('is deterministic per seed', () => {
    expect(generateStocks('abc')).toEqual(generateStocks('abc'))
    expect(generateStocks('abc')).not.toEqual(generateStocks('xyz'))
  })
 
  it('creates the requested count with unique symbols', () => {
    const s = generateStocks(1, 25)
    expect(s).toHaveLength(25)
    expect(new Set(s.map((x) => x.symbol)).size).toBe(25)
  })
 
  it('covers every sector', () => {
    const sectors = new Set(generateStocks(99).map((s) => s.sector))
    for (const sec of SECTORS) expect(sectors.has(sec)).toBe(true)
  })
 
  it('has sane values and small caps are wilder than large caps on average', () => {
    const s = generateStocks(5)
    for (const x of s) {
      expect(x.listingPrice).toBeGreaterThan(0)
      expect(x.annualVol).toBeGreaterThan(0.1)
      expect(x.annualVol).toBeLessThan(0.7)
      expect(Math.abs(x.listingPrice / 0.05 - Math.round(x.listingPrice / 0.05))).toBeLessThan(1e-6)
    }
    const avg = (t: string) => {
      const g = s.filter((x) => x.capTier === t)
      return g.reduce((a, x) => a + x.annualVol, 0) / g.length
    }
    expect(avg('small')).toBeGreaterThan(avg('large'))
  })
})
 