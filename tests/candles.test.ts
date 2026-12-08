
import { describe, expect, it } from 'vitest'

import { makeTick } from '../src/engine/clock'

import {
  aggregateCandles,
  getCandleStartTick,
  updateCandle,
  type CandleSample,
} from '../src/engine/market/candles'

const sample = (
  hour: number,
  minute: number,
  price: number,
  volume = 100,
): CandleSample => ({
  stockId: 'TEST',
  tick: makeTick(2026, 1, 5, hour, minute),
  price,
  volume,
})

describe('candlestick engine', () => {
  it('creates a candle from the first price sample', () => {
    const result = updateCandle([], sample(9, 15, 100), '1m')

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      stockId: 'TEST',
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      volume: 100,
    })
  })

  it('updates OHLC values inside the same candle period', () => {
    let candles = updateCandle([], sample(9, 15, 100), '5m')
    candles = updateCandle(candles, sample(9, 16, 105), '5m')
    candles = updateCandle(candles, sample(9, 17, 98), '5m')
    candles = updateCandle(candles, sample(9, 18, 103), '5m')

    expect(candles).toHaveLength(1)
    expect(candles[0]).toMatchObject({
      open: 100,
      high: 105,
      low: 98,
      close: 103,
      volume: 400,
    })
  })

  it('starts a new candle when the interval changes', () => {
    let candles = updateCandle([], sample(9, 15, 100), '5m')
    candles = updateCandle(candles, sample(9, 19, 104), '5m')
    candles = updateCandle(candles, sample(9, 20, 110), '5m')

    expect(candles).toHaveLength(2)
    expect(candles[0].close).toBe(104)
    expect(candles[1].open).toBe(110)
  })

  it('aligns candles to the market opening time', () => {
    const start = makeTick(2026, 1, 5, 9, 15)

    expect(getCandleStartTick(
      makeTick(2026, 1, 5, 9, 19),
      '5m',
    )).toBe(start)

    expect(getCandleStartTick(
      makeTick(2026, 1, 5, 9, 20),
      '5m',
    )).toBe(start + 5)
  })

  it('creates one daily candle for a trading session', () => {
    const first = getCandleStartTick(
      makeTick(2026, 1, 5, 9, 15),
      '1d',
    )

    const later = getCandleStartTick(
      makeTick(2026, 1, 5, 15, 29),
      '1d',
    )

    expect(first).toBe(later)
  })

  it('aggregates smaller candles into larger candles', () => {
    let candles = updateCandle([], sample(9, 15, 100, 10), '1m')
    candles = updateCandle(candles, sample(9, 16, 105, 20), '1m')
    candles = updateCandle(candles, sample(9, 17, 98, 30), '1m')
    candles = updateCandle(candles, sample(9, 18, 103, 40), '1m')
    candles = updateCandle(candles, sample(9, 19, 101, 50), '1m')
    candles = updateCandle(candles, sample(9, 20, 108, 60), '1m')

    const aggregated = aggregateCandles(candles, '5m')

    expect(aggregated).toHaveLength(2)

    expect(aggregated[0]).toMatchObject({
      open: 100,
      high: 105,
      low: 98,
      close: 101,
      volume: 150,
    })

    expect(aggregated[1]).toMatchObject({
      open: 108,
      high: 108,
      low: 108,
      close: 108,
      volume: 60,
    })
  })

  it('rejects invalid price and volume values', () => {
    expect(() =>
      updateCandle([], sample(9, 15, -10), '1m'),
    ).toThrow(RangeError)

    expect(() =>
      updateCandle([], sample(9, 15, 100, -5), '1m'),
    ).toThrow(RangeError)
  })

  it('does not mutate the original candle series', () => {
    const original = updateCandle(
      [],
      sample(9, 15, 100),
      '5m',
    )

    const updated = updateCandle(
      original,
      sample(9, 16, 110),
      '5m',
    )

    expect(original[0].close).toBe(100)
    expect(updated[0].close).toBe(110)
    expect(original).not.toBe(updated)
  })
})
