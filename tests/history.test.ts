
import { describe, expect, it } from 'vitest'

import { makeTick } from '../src/engine/clock'
import { advanceOneMinute } from '../src/engine/step'
import { createInitialGameState } from '../src/engine/state'

import {
  createMarketHistory,
  getChartCandles,
  recordMarketSnapshot,
} from '../src/engine/market/history'

describe('market history', () => {
  it('creates an empty history store', () => {
    expect(createMarketHistory()).toEqual({})
  })

  it('records a snapshot for every stock', () => {
    const initial = createInitialGameState('history-test')
    const advanced = advanceOneMinute(initial)

    const history = recordMarketSnapshot(
      createMarketHistory(),
      advanced,
      initial.tick,
    )

    expect(Object.keys(history)).toHaveLength(initial.stocks.length)

    for (const stock of initial.stocks) {
      expect(history[String(stock.id)]).toHaveLength(1)
    }
  })

  it('records the price from the processed market state', () => {
    const initial = createInitialGameState('price-history')
    const advanced = advanceOneMinute(initial)

    const history = recordMarketSnapshot(
      createMarketHistory(),
      advanced,
      initial.tick,
    )

    const stockId = advanced.quotes[0].stockId
    const candle = history[String(stockId)][0]

    expect(candle.open).toBe(advanced.quotes[0].price)
    expect(candle.close).toBe(advanced.quotes[0].price)
  })

  it('does not record a snapshot outside market hours', () => {
    const initial = createInitialGameState('closed-history', {
      startTick: makeTick(2026, 1, 5, 15, 30),
    })

    const advanced = advanceOneMinute(initial)
    const emptyHistory = createMarketHistory()

    const result = recordMarketSnapshot(
      emptyHistory,
      advanced,
      initial.tick,
    )

    expect(result).toBe(emptyHistory)
    expect(result).toEqual({})
  })

  it('builds multiple one-minute candles over time', () => {
    const initial = createInitialGameState('multiple-candles')
    let state = initial
    let history = createMarketHistory()

    for (let i = 0; i < 5; i++) {
      const processedTick = state.tick
      state = advanceOneMinute(state)

      history = recordMarketSnapshot(
        history,
        state,
        processedTick,
      )
    }

    expect(history[String(initial.stocks[0].id)]).toHaveLength(5)
  })

  it('provides aggregated candles for larger chart intervals', () => {
    const initial = createInitialGameState('aggregate-history')
    let state = initial
    let history = createMarketHistory()

    for (let i = 0; i < 10; i++) {
      const processedTick = state.tick
      state = advanceOneMinute(state)

      history = recordMarketSnapshot(
        history,
        state,
        processedTick,
      )
    }

    const stockId = initial.stocks[0].id
    const oneMinute = getChartCandles(history, stockId, '1m')
    const fiveMinute = getChartCandles(history, stockId, '5m')

    expect(oneMinute).toHaveLength(10)
    expect(fiveMinute).toHaveLength(2)
  })

  it('returns an empty array for an unknown stock', () => {
    expect(
      getChartCandles(createMarketHistory(), 'UNKNOWN', '1m'),
    ).toEqual([])
  })

  it('does not mutate the original history', () => {
    const initial = createInitialGameState('immutable-history')
    const advanced = advanceOneMinute(initial)
    const original = createMarketHistory()

    const updated = recordMarketSnapshot(
      original,
      advanced,
      initial.tick,
    )

    expect(original).toEqual({})
    expect(updated).not.toBe(original)
  })

  it('records generated non-zero volume', () => {
    const initial = createInitialGameState('volume-history-test')
    const advanced = advanceOneMinute(initial)

    const history = recordMarketSnapshot(
      createMarketHistory(),
      advanced,
      initial.tick,
    )

    const stockId = initial.stocks[0].id
    const candle = history[String(stockId)][0]

    expect(candle.volume).toBeGreaterThan(0)
    expect(Number.isInteger(candle.volume)).toBe(true)
  })
})
