
import {
  MARKET_OPEN,
  marketPhase,
  type Tick,
  tickToParts,
} from '../clock'

import type { GameState } from '../state'

import {
  aggregateCandles,
  updateCandle,
  type Candle,
  type CandleInterval,
} from './candles'

import { generateMinuteVolume } from './volume'

export type MarketHistory = Record<string, Candle[]>

export function createMarketHistory(): MarketHistory {
  return {}
}

/**
 * Record the price and generated volume for each stock
 * during one already-processed market minute.
 */
export function recordMarketSnapshot(
  history: MarketHistory,
  state: GameState,
  processedTick: Tick,
): MarketHistory {
  if (marketPhase(processedTick, state.calendarSeed) !== 'open') {
    return history
  }

  const parts = tickToParts(processedTick)
  const minuteOfSession = parts.minuteOfDay - MARKET_OPEN

  const nextHistory: MarketHistory = { ...history }

  for (const quote of state.quotes) {
    const stock = state.stocks.find(
      (item) => item.id === quote.stockId,
    )

    if (!stock) {
      throw new Error(`Stock not found for quote: ${quote.stockId}`)
    }

    const volume = generateMinuteVolume(
      state.seed,
      stock,
      quote.price,
      processedTick,
      minuteOfSession,
    )

    const existing = history[String(quote.stockId)] ?? []

    nextHistory[String(quote.stockId)] = updateCandle(
      existing,
      {
        stockId: quote.stockId,
        tick: processedTick,
        price: quote.price,
        volume,
      },
      '1m',
    )
  }

  return nextHistory
}

export function getChartCandles(
  history: MarketHistory,
  stockId: string | number,
  interval: CandleInterval,
): Candle[] {
  const minuteCandles = history[String(stockId)] ?? []

  if (interval === '1m') {
    return minuteCandles.slice()
  }

  return aggregateCandles(minuteCandles, interval)
}
