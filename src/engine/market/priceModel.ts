/**
 * Price model: one step = one simulated minute.
 *
 * Each tick's return for stock i is a blend of three independent shocks:
 *   market (everyone), sector (same-sector stocks), idiosyncratic (just this stock),
 * scaled by the stock's volatility, an intraday U-shape (busy open/close),
 * and a GARCH(1,1)-style multiplier so calm and wild periods cluster.
 * Rare jumps are added on top. Circuit bands clamp the result.
 *
 * Random draw order is fixed, so a given RNG state always gives the same tick.
 */
import { Rng } from '../rng'
import { TRADING_MINUTES_PER_DAY } from '../clock'
import { applyCircuit, roundToTick } from './circuits'
import { SECTORS, NEUTRAL_CONTEXT, type MarketContext, type Quote, type Stock } from './types'
 
const TRADING_DAYS_PER_YEAR = 248
const DT_DAY = 1 / TRADING_DAYS_PER_YEAR
const DT_TICK = DT_DAY / TRADING_MINUTES_PER_DAY
/** Share of a day's variance that arrives as the overnight gap at the open. */
const GAP_VAR_SHARE = 0.15
const W_SECTOR = 0.4
// GARCH(1,1) on a variance multiplier h with long-run mean 1
const G_ALPHA = 0.04
const G_BETA = 0.95
const H_MIN = 0.25
const H_MAX = 6
 
/** Volatility is higher right after the open and into the close. Normalised to mean-square 1. */
const INTRADAY: number[] = (() => {
  const raw = Array.from({ length: TRADING_MINUTES_PER_DAY }, (_, m) =>
    1 + 1.0 * Math.exp(-m / 25) + 0.35 * Math.exp(-(TRADING_MINUTES_PER_DAY - 1 - m) / 20),
  )
  const meanSq = raw.reduce((s, x) => s + x * x, 0) / raw.length
  return raw.map((x) => x / Math.sqrt(meanSq))
})()
 
const SECTOR_INDEX = new Map(SECTORS.map((s, i) => [s, i]))
 
const marketWeight = (beta: number) => Math.min(0.7, 0.35 * beta)
 
interface Shocks {
  market: number
  sector: number[]
}
function drawShocks(rng: Rng): Shocks {
  return { market: rng.normal(), sector: SECTORS.map(() => rng.normal()) }
}
 
function blend(stock: Stock, shocks: Shocks, zIdio: number): number {
  const wM = marketWeight(stock.beta)
  const wI = Math.sqrt(1 - wM * wM - W_SECTOR * W_SECTOR)
  const sIdx = SECTOR_INDEX.get(stock.sector)!
  return wM * shocks.market + W_SECTOR * shocks.sector[sIdx] + wI * zIdio
}
 
export function createQuotes(stocks: readonly Stock[]): Quote[] {
  return stocks.map((s) => {
    const p = roundToTick(s.listingPrice, s.tickSize)
    return {
      stockId: s.id, exact: p, price: p, prevClose: p,
      dayOpen: p, dayHigh: p, dayLow: p, volMult: 1, circuit: null,
    }
  })
}
 
/** Start of a new day: yesterday's price becomes prevClose, then the overnight gap hits. */
export function openDay(
  stocks: readonly Stock[], quotes: readonly Quote[], rng: Rng, ctx: MarketContext = NEUTRAL_CONTEXT,
  stockDrift: Readonly<Record<string, number>> = {},
): Quote[] {
  const shocks = drawShocks(rng)
  return quotes.map((q, i) => {
    const s = stocks[i]
    const z = blend(s, shocks, rng.normal())
    const sigma = s.annualVol * ctx.regimeVol
    const economicDrift = stockDrift[String(s.id)] ?? 0
    const r = economicDrift * GAP_VAR_SHARE * DT_DAY + sigma * Math.sqrt(GAP_VAR_SHARE * DT_DAY * q.volMult) * z
    const prevClose = q.price
    const c = applyCircuit(q.exact * Math.exp(r), prevClose, s.circuitBand, s.tickSize)
    const price = roundToTick(c.exact, s.tickSize)
    return { ...q, exact: c.exact, price, prevClose, dayOpen: price, dayHigh: price, dayLow: price, circuit: c.circuit }
  })
}
 
/** Advance one minute. `minuteOfSession` is 0..374 (0 = 09:15). */
export function stepTick(
  stocks: readonly Stock[], quotes: readonly Quote[], rng: Rng, minuteOfSession: number,
  ctx: MarketContext = NEUTRAL_CONTEXT, stockDrift: Readonly<Record<string, number>> = {},
): Quote[] {
  const shocks = drawShocks(rng)
  const f = INTRADAY[Math.min(Math.max(minuteOfSession, 0), TRADING_MINUTES_PER_DAY - 1)]
  return quotes.map((q, i) => {
    const s = stocks[i]
    const z = blend(s, shocks, rng.normal())
    const sigma = s.annualVol * ctx.regimeVol
    const sd = sigma * Math.sqrt((1 - GAP_VAR_SHARE) * DT_TICK * q.volMult) * f
    const drift = s.annualDrift + ctx.regimeDrift * s.beta + (stockDrift[String(s.id)] ?? 0)
    let r = (drift - 0.5 * sigma * sigma) * DT_TICK + sd * z
    if (rng.chance(s.jumpsPerYear * DT_TICK)) {
      r += (rng.chance(0.5) ? 1 : -1) * sigma * rng.range(0.1, 0.25)
    }
    const c = applyCircuit(q.exact * Math.exp(r), q.prevClose, s.circuitBand, s.tickSize)
    const price = roundToTick(c.exact, s.tickSize)
    const h = 1 - G_ALPHA - G_BETA + G_ALPHA * q.volMult * z * z + G_BETA * q.volMult
    return {
      ...q, exact: c.exact, price, circuit: c.circuit,
      dayHigh: Math.max(q.dayHigh, price), dayLow: Math.min(q.dayLow, price),
      volMult: Math.min(H_MAX, Math.max(H_MIN, h)),
    }
  })
}
 
/** Convenience: one full trading day (gap + 375 ticks). */
export function runTradingDay(
  stocks: readonly Stock[], quotes: readonly Quote[], rng: Rng, ctx: MarketContext = NEUTRAL_CONTEXT,
  stockDrift: Readonly<Record<string, number>> = {},
): Quote[] {
  let q = openDay(stocks, quotes, rng, ctx, stockDrift)
  for (let m = 0; m < TRADING_MINUTES_PER_DAY; m++) q = stepTick(stocks, q, rng, m, ctx, stockDrift)
  return q
}
 