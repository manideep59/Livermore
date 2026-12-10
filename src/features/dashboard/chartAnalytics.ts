import type { Candle } from '../../engine/market/candles'
import { tickToParts } from '../../engine/clock'

export type ChartIndicator = 'sma' | 'ema' | 'vwap' | 'bollinger' | 'rsi' | 'macd'

export interface IndicatorPoint {
  time: number
  value: number
}

export interface BollingerPoint {
  time: number
  upper: number
  middle: number
  lower: number
}

export interface MacdPoint {
  time: number
  macd: number
  signal: number
  histogram: number
}

export interface ChartIndicatorData {
  sma: IndicatorPoint[]
  ema: IndicatorPoint[]
  vwap: IndicatorPoint[]
  bollinger: BollingerPoint[]
  rsi: IndicatorPoint[]
  macd: MacdPoint[]
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function emaValues(values: readonly number[], period: number): number[] {
  if (period <= 0) throw new RangeError('EMA period must be positive')
  if (values.length === 0) return []
  const multiplier = 2 / (period + 1)
  const result = [values[0]]
  for (let index = 1; index < values.length; index += 1) {
    result.push(values[index] * multiplier + result[index - 1] * (1 - multiplier))
  }
  return result
}

function points(candles: readonly Candle[], values: readonly number[]): IndicatorPoint[] {
  return candles.flatMap((candle, index) => {
    const value = values[index]
    return Number.isFinite(value) ? [{ time: candle.startTick, value }] : []
  })
}

export function calculateChartIndicators(candles: readonly Candle[]): ChartIndicatorData {
  const closes = candles.map((candle) => candle.close)
  const smaValues = closes.map((_, index) => index < 19 ? Number.NaN : average(closes.slice(index - 19, index + 1)))
  const ema = emaValues(closes, 20)
  let cumulativePriceVolume = 0
  let cumulativeVolume = 0
  let currentDayIndex: number | null = null
  const vwapValues = candles.map((candle) => {
    const dayIndex = tickToParts(candle.startTick).dayIndex
    if (dayIndex !== currentDayIndex) {
      cumulativePriceVolume = 0
      cumulativeVolume = 0
      currentDayIndex = dayIndex
    }
    cumulativePriceVolume += ((candle.high + candle.low + candle.close) / 3) * candle.volume
    cumulativeVolume += candle.volume
    return cumulativeVolume > 0 ? cumulativePriceVolume / cumulativeVolume : candle.close
  })
  const bollinger = candles.flatMap((candle, index) => {
    if (index < 19) return []
    const window = closes.slice(index - 19, index + 1)
    const middle = average(window)
    const variance = average(window.map((value) => (value - middle) ** 2))
    const deviation = Math.sqrt(variance)
    return [{ time: candle.startTick, upper: middle + 2 * deviation, middle, lower: middle - 2 * deviation }]
  })
  const rsiValues = closes.map((_, index) => {
    if (index < 14) return Number.NaN
    let gains = 0
    let losses = 0
    for (let cursor = index - 13; cursor <= index; cursor += 1) {
      const change = closes[cursor] - closes[cursor - 1]
      if (change > 0) gains += change
      else losses -= change
    }
    if (losses === 0) return gains === 0 ? 50 : 100
    const relativeStrength = (gains / 14) / (losses / 14)
    return 100 - 100 / (1 + relativeStrength)
  })
  const fast = emaValues(closes, 12)
  const slow = emaValues(closes, 26)
  const macdValues = fast.map((value, index) => value - slow[index])
  const signalValues = emaValues(macdValues, 9)
  const macd = candles.flatMap((candle, index) => index < 25 ? [] : [{
    time: candle.startTick,
    macd: macdValues[index],
    signal: signalValues[index],
    histogram: macdValues[index] - signalValues[index],
  }])

  return {
    sma: points(candles, smaValues),
    ema: points(candles, ema),
    vwap: points(candles, vwapValues),
    bollinger,
    rsi: points(candles, rsiValues),
    macd,
  }
}

export function calculateMacd(candles: readonly Candle[]): MacdPoint[] {
  const closes = candles.map((candle) => candle.close)
  if (closes.length < 26) return []
  const fast = emaValues(closes, 12)
  const slow = emaValues(closes, 26)
  const macd = fast.map((value, index) => value - slow[index])
  const signal = emaValues(macd, 9)
  return candles.flatMap((candle, index) => index < 25 ? [] : [{
    time: candle.startTick,
    macd: macd[index],
    signal: signal[index],
    histogram: macd[index] - signal[index],
  }])
}
