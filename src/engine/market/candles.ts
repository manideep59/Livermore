
import {
  MARKET_CLOSE,
  MARKET_OPEN,
  makeTick,
  tickToParts,
  type Tick,
} from '../clock'

export type CandleInterval =
  | '1m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '1d'

export type StockId = string | number

export interface Candle {
  stockId: StockId
  interval: CandleInterval
  startTick: Tick
  open: number
  high: number
  low: number
  close: number
  volume: number
}

const INTERVAL_MINUTES: Record<CandleInterval, number> = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '1d': 375,
}

export interface CandleSample {
  stockId: StockId
  tick: Tick
  price: number
  volume: number
}

/** Return the start of the candle bucket containing a market tick. */
export function getCandleStartTick(
  tick: Tick,
  interval: CandleInterval,
): Tick {
  const parts = tickToParts(tick)

  if (
    parts.minuteOfDay < MARKET_OPEN ||
    parts.minuteOfDay >= MARKET_CLOSE
  ) {
    throw new RangeError('Candle samples must fall within market hours')
  }

  const sessionStart = makeTick(
    parts.year,
    parts.month,
    parts.day,
    9,
    15,
  )

  if (interval === '1d') {
    return sessionStart
  }

  const elapsed = parts.minuteOfDay - MARKET_OPEN
  const duration = INTERVAL_MINUTES[interval]

  return sessionStart + Math.floor(elapsed / duration) * duration
}

function validateSample(sample: CandleSample): void {
  if (
  typeof sample.stockId !== 'string' &&
  typeof sample.stockId !== 'number'
) {
  throw new TypeError('stockId must be a string or number')
}

if (
  typeof sample.stockId === 'string' &&
  !sample.stockId.trim()
    ) {
  throw new TypeError('stockId cannot be empty')
    }

    if (
  typeof sample.stockId === 'number' &&
  !Number.isSafeInteger(sample.stockId)
    ) {
  throw new TypeError('numeric stockId must be a safe integer')
    }

  if (!Number.isSafeInteger(sample.tick)) {
    throw new TypeError('tick must be a safe integer')
  }

  if (!Number.isFinite(sample.price) || sample.price <= 0) {
    throw new RangeError('price must be a positive finite number')
  }

  if (!Number.isFinite(sample.volume) || sample.volume < 0) {
    throw new RangeError('volume must be a non-negative finite number')
  }
}

/**
 * Add a price sample to a candle series.
 *
 * Returns a new array and never modifies the original series.
 * Samples must arrive in chronological order.
 */
export function updateCandle(
  series: Candle[],
  sample: CandleSample,
  interval: CandleInterval,
): Candle[] {
  validateSample(sample)

  const startTick = getCandleStartTick(sample.tick, interval)
  const last = series[series.length - 1]

  if (last) {
    if (last.stockId !== sample.stockId) {
      throw new Error('A candle series can contain only one stock')
    }

    if (last.interval !== interval) {
      throw new Error('Candle interval does not match the series')
    }

    if (startTick < last.startTick) {
      throw new Error('Candle samples must be chronological')
    }

    if (startTick === last.startTick) {
      const updated: Candle = {
        ...last,
        high: Math.max(last.high, sample.price),
        low: Math.min(last.low, sample.price),
        close: sample.price,
        volume: last.volume + sample.volume,
      }

      return [...series.slice(0, -1), updated]
    }
  }

  const candle: Candle = {
    stockId: sample.stockId,
    interval,
    startTick,
    open: sample.price,
    high: sample.price,
    low: sample.price,
    close: sample.price,
    volume: sample.volume,
  }

  return [...series, candle]
}

/**
 * Convert a smaller-interval candle series into a larger interval.
 *
 * Example: 1-minute candles -> 5-minute candles.
 */
export function aggregateCandles(
  source: Candle[],
  targetInterval: CandleInterval,
): Candle[] {
  if (source.length === 0) {
    return []
  }

  const sourceInterval = source[0].interval

  if (
    INTERVAL_MINUTES[targetInterval] <=
    INTERVAL_MINUTES[sourceInterval]
  ) {
    throw new RangeError(
      'Target interval must be larger than source interval',
    )
  }

  const stockId = source[0].stockId
  const result: Candle[] = []

  for (const candle of source) {
    if (
      candle.stockId !== stockId ||
      candle.interval !== sourceInterval
    ) {
      throw new Error('Source candles must have matching stock and interval')
    }

    const startTick = getCandleStartTick(
      candle.startTick,
      targetInterval,
    )

    const last = result[result.length - 1]

    if (last && startTick < last.startTick) {
      throw new Error('Source candles must be chronological')
    }

    if (last && startTick === last.startTick) {
      last.high = Math.max(last.high, candle.high)
      last.low = Math.min(last.low, candle.low)
      last.close = candle.close
      last.volume += candle.volume
    } else {
      result.push({
        stockId,
        interval: targetInterval,
        startTick,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
      })
    }
  }

  return result
}
