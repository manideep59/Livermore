import { describe, expect, it } from 'vitest'
import type { Candle } from '../src/engine/market/candles'
import { calculateChartIndicators, calculateMacd } from '../src/features/dashboard/chartAnalytics'

function createCandles(count: number): Candle[] {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index
    return {
      stockId: 1,
      interval: '1m',
      startTick: 1000 + index,
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 100 + index,
    }
  })
}

describe('chart indicator calculations', () => {
  it('calculates SMA, EMA, VWAP, Bollinger Bands and RSI from OHLCV candles', () => {
    const candles = createCandles(40)
    const result = calculateChartIndicators(candles)
    expect(result.sma).toHaveLength(21)
    expect(result.ema).toHaveLength(40)
    expect(result.vwap).toHaveLength(40)
    expect(result.bollinger).toHaveLength(21)
    expect(result.rsi.at(-1)?.value).toBe(100)
    expect(result.bollinger.at(-1)!.upper).toBeGreaterThan(result.bollinger.at(-1)!.middle)
    expect(result.bollinger.at(-1)!.middle).toBeGreaterThan(result.bollinger.at(-1)!.lower)
  })

  it('calculates MACD line, signal and histogram after the warm-up period', () => {
    const result = calculateMacd(createCandles(40))
    expect(result).toHaveLength(15)
    expect(result.at(-1)!.macd).toBeGreaterThan(0)
    expect(result.at(-1)!.histogram).toBeDefined()
  })


  it('resets VWAP at the start of a new trading day', () => {
    const candles = [
      { ...createCandles(1)[0], startTick: 1439, close: 110, high: 111, low: 109, volume: 1000 },
      { ...createCandles(1)[0], startTick: 1440, close: 125, high: 126, low: 124, volume: 10 },
    ]
    const result = calculateChartIndicators(candles)
    expect(result.vwap[1].value).toBeCloseTo(125)
  })

  it('returns empty indicator series when there is no candle history', () => {
    const result = calculateChartIndicators([])
    expect(result.sma).toEqual([])
    expect(result.ema).toEqual([])
    expect(result.vwap).toEqual([])
    expect(result.bollinger).toEqual([])
    expect(result.rsi).toEqual([])
    expect(calculateMacd([])).toEqual([])
  })
})
