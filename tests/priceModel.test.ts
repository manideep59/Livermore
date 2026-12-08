import { describe, it, expect } from 'vitest'
import { Rng } from '../src/engine/rng'
import { generateStocks } from '../src/engine/market/generator'
import { createQuotes, runTradingDay, openDay, stepTick } from '../src/engine/market/priceModel'
import type { Stock } from '../src/engine/market/types'
 
function simulate(seed: string, days: number) {
  const stocks = generateStocks(seed)
  const rng = new Rng(`${seed}:prices`)
  let q = createQuotes(stocks)
  const closes: number[][] = []
  for (let d = 0; d < days; d++) {
    q = runTradingDay(stocks, q, rng)
    closes.push(q.map((x) => x.price))
  }
  return { stocks, q, closes }
}
 
describe('price model', () => {
  it('is deterministic: same seed, same path', () => {
    expect(simulate('s', 5).closes).toEqual(simulate('s', 5).closes)
    expect(simulate('s', 5).closes).not.toEqual(simulate('t', 5).closes)
  })
 
  it('prices stay positive and on the ₹0.05 tick', () => {
    const { q } = simulate('ticks', 30)
    for (const x of q) {
      expect(x.price).toBeGreaterThan(0)
      expect(Math.abs(x.price / 0.05 - Math.round(x.price / 0.05))).toBeLessThan(1e-6)
    }
  })
 
  it('circuit bands are never violated, even for an absurdly volatile stock', () => {
    const wild: Stock = { ...generateStocks('c')[0], annualVol: 4, circuitBand: 0.05, jumpsPerYear: 200 }
    const rng = new Rng('wild')
    let q = createQuotes([wild])
    let hits = 0
    for (let d = 0; d < 20; d++) {
      q = openDay([wild], q, rng)
      for (let m = 0; m < 375; m++) {
        q = stepTick([wild], q, rng, m)
        const x = q[0]
        expect(x.price).toBeLessThanOrEqual(x.prevClose * 1.05 + 1e-6)
        expect(x.price).toBeGreaterThanOrEqual(x.prevClose * 0.95 - 1e-6)
        if (x.circuit) hits++
      }
    }
    expect(hits).toBeGreaterThan(0)
  })
 
  it('realised yearly volatility is close to the configured value', () => {
    const base = generateStocks('v')[0]
    const stock: Stock = { ...base, annualVol: 0.3, annualDrift: 0, beta: 1, circuitBand: 0.2, jumpsPerYear: 0, listingPrice: 1000 }
    const rng = new Rng('vol')
    let q = createQuotes([stock])
    const closes: number[] = [q[0].exact]
    for (let d = 0; d < 250; d++) {
      q = runTradingDay([stock], q, rng)
      closes.push(q[0].exact)
    }
    const rets = closes.slice(1).map((c, i) => Math.log(c / closes[i]))
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length
    const sd = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (rets.length - 1))
    const annual = sd * Math.sqrt(248)
    expect(annual).toBeGreaterThan(0.3 * 0.75)
    expect(annual).toBeLessThan(0.3 * 1.25)
  })
 
  it('same-sector stocks move together more than different-sector stocks', () => {
    const { stocks, closes } = simulate('corr', 250)
    const rets = stocks.map((_, i) => closes.slice(1).map((row, d) => Math.log(row[i] / closes[d][i])))
    const corr = (a: number[], b: number[]) => {
      const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n
      let sab = 0, saa = 0, sbb = 0
      for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2 }
      return sab / Math.sqrt(saa * sbb)
    }
    let same = 0, nSame = 0, diff = 0, nDiff = 0
    for (let i = 0; i < stocks.length; i++)
      for (let j = i + 1; j < stocks.length; j++) {
        const c = corr(rets[i], rets[j])
        if (stocks[i].sector === stocks[j].sector) { same += c; nSame++ } else { diff += c; nDiff++ }
      }
    expect(same / nSame).toBeGreaterThan(diff / nDiff)
    expect(diff / nDiff).toBeGreaterThan(0) // everything shares the market factor
  })
})
 