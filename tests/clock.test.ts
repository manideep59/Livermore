import { describe, it, expect } from 'vitest'
import {
  makeTick, tickToParts, marketPhase, isMarketOpen, nextMarketOpen,
  isTradingDay, formatIST, MARKET_OPEN,
} from '../src/engine/clock'
 
const SEED = 12345
 
describe('clock', () => {
  it('epoch is Monday 5 Jan 2026 00:00', () => {
    const p = tickToParts(0)
    expect([p.year, p.month, p.day, p.weekday]).toEqual([2026, 1, 5, 0])
  })
 
  it('makeTick and tickToParts round-trip', () => {
    const t = makeTick(2026, 3, 18, 14, 45)
    const p = tickToParts(t)
    expect([p.year, p.month, p.day, p.hour, p.minute]).toEqual([2026, 3, 18, 14, 45])
  })
 
  it('formats nicely', () => {
    expect(formatIST(makeTick(2026, 1, 5, 9, 15))).toBe('Mon, 05 Jan 2026, 09:15')
  })
 
  it('market is open 09:15 to 15:29 on a normal weekday only', () => {
    const d = (h: number, m: number) => makeTick(2026, 1, 7, h, m) // Wed
    expect(isTradingDay(2, SEED)).toBe(true)
    expect(marketPhase(d(9, 5), SEED)).toBe('pre-open')
    expect(isMarketOpen(d(9, 14), SEED)).toBe(false)
    expect(isMarketOpen(d(9, 15), SEED)).toBe(true)
    expect(isMarketOpen(d(15, 29), SEED)).toBe(true)
    expect(isMarketOpen(d(15, 30), SEED)).toBe(false)
  })
 
  it('weekends are closed', () => {
    expect(marketPhase(makeTick(2026, 1, 10, 11, 0), SEED)).toBe('closed') // Sat
    expect(marketPhase(makeTick(2026, 1, 11, 11, 0), SEED)).toBe('closed') // Sun
  })
 
  it('Republic Day (26 Jan 2026, Monday) is a holiday', () => {
    expect(marketPhase(makeTick(2026, 1, 26, 11, 0), SEED)).toBe('closed')
  })
 
  it('nextMarketOpen skips the weekend', () => {
    const fridayEvening = makeTick(2026, 1, 9, 16, 0)
    const next = nextMarketOpen(fridayEvening, SEED)
    expect(next).toBe(makeTick(2026, 1, 12, 9, 15)) // Monday
    expect(tickToParts(next).minuteOfDay).toBe(MARKET_OPEN)
  })
 
  it('nextMarketOpen before open on a trading day returns same day', () => {
    expect(nextMarketOpen(makeTick(2026, 1, 7, 8, 0), SEED)).toBe(makeTick(2026, 1, 7, 9, 15))
  })
 
  it('holidays are deterministic per seed', () => {
    const a = Array.from({ length: 300 }, (_, i) => isTradingDay(i, SEED))
    const b = Array.from({ length: 300 }, (_, i) => isTradingDay(i, SEED))
    expect(a).toEqual(b)
  })
})
 