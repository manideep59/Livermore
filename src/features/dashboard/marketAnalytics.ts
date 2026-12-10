import type { SimulationControllerState } from '../../engine/controller'
import { tickToParts } from '../../engine/clock'
import type { Candle } from '../../engine/market/candles'
import type { Sector, Stock, Quote } from '../../engine/market/types'

export interface StockMarketRow {
  stock: Stock
  quote: Quote
  dayChange: number
  dayChangePercent: number
  totalChangePercent: number
  dayVolume: number
  intradayRangePercent: number
}

export interface SectorMarketRow {
  sector: Sector
  constituents: number
  averageChangePercent: number
  advancing: number
  declining: number
  volume: number
}

export interface BenchmarkPoint {
  tick: number
  value: number
}

export interface MarketAnalytics {
  benchmarkValue: number
  benchmarkChangePercent: number
  benchmarkHistory: BenchmarkPoint[]
  stocks: StockMarketRow[]
  sectors: SectorMarketRow[]
  advancers: number
  decliners: number
  unchanged: number
  totalVolume: number
  topGainers: StockMarketRow[]
  topDecliners: StockMarketRow[]
  mostActive: StockMarketRow[]
}

function getCurrentSessionVolume(
  candles: readonly Candle[],
  currentDayIndex: number,
): number {
  return candles.reduce((total, candle) => {
    const dayIndex = tickToParts(candle.startTick).dayIndex
    return dayIndex === currentDayIndex ? total + candle.volume : total
  }, 0)
}

/**
 * Derive market analytics only from the current simulation controller.
 * Daily changes use the engine's previous close; lifetime changes use listing price.
 * Volume is summed from the engine's recorded 1-minute candles for the current session.
 */
export function selectMarketAnalytics(
  state: SimulationControllerState,
): MarketAnalytics {
  const currentDayIndex = tickToParts(state.game.tick).dayIndex
  const stocks: StockMarketRow[] = state.game.stocks.map((stock) => {
    const quote = state.game.quotes.find((item) => item.stockId === stock.id)
    if (!quote) throw new Error(`Missing quote for stock ${stock.id}`)
    const candles = state.history[String(stock.id)] ?? []
    const dayChange = quote.price - quote.prevClose
    const dayChangePercent = quote.prevClose > 0 ? dayChange / quote.prevClose * 100 : 0
    const intradayRangePercent = quote.prevClose > 0
      ? (quote.dayHigh - quote.dayLow) / quote.prevClose * 100
      : 0
    return {
      stock,
      quote,
      dayChange,
      dayChangePercent,
      totalChangePercent: stock.listingPrice > 0
        ? (quote.price / stock.listingPrice - 1) * 100
        : 0,
      dayVolume: getCurrentSessionVolume(candles, currentDayIndex),
      intradayRangePercent,
    }
  })

  const sectors = (['IT', 'Banking', 'Pharma', 'Energy', 'Auto', 'FMCG', 'Metals'] as const)
    .map((sector) => {
      const constituents = stocks.filter((row) => row.stock.sector === sector)
      return {
        sector,
        constituents: constituents.length,
        averageChangePercent: constituents.length
          ? constituents.reduce((sum, row) => sum + row.dayChangePercent, 0) / constituents.length
          : 0,
        advancing: constituents.filter((row) => row.dayChangePercent > 0).length,
        declining: constituents.filter((row) => row.dayChangePercent < 0).length,
        volume: constituents.reduce((sum, row) => sum + row.dayVolume, 0),
      }
    })
    .filter((row) => row.constituents > 0)
    .sort((a, b) => b.averageChangePercent - a.averageChangePercent)

  const advancers = stocks.filter((row) => row.dayChangePercent > 0).length
  const decliners = stocks.filter((row) => row.dayChangePercent < 0).length
  const primaryRows = stocks.filter((row) => row.stock.id < 30)
  const benchmarkChangePercent = primaryRows.length
    ? primaryRows.reduce((sum, row) => sum + row.dayChangePercent, 0) / primaryRows.length
    : 0
  const benchmarkValue = primaryRows.length
    ? 1000 * primaryRows.reduce((sum, row) => sum + row.quote.price / row.stock.listingPrice, 0) / primaryRows.length
    : 1000

  const primaryIds = new Set(primaryRows.map((row) => row.stock.id))
  const historyByTick = new Map<number, number[]>()
  for (const stock of state.game.stocks.filter((item) => primaryIds.has(item.id))) {
    for (const candle of state.history[String(stock.id)] ?? []) {
      const returns = historyByTick.get(candle.startTick) ?? []
      returns.push(candle.close / stock.listingPrice)
      historyByTick.set(candle.startTick, returns)
    }
  }
  const benchmarkHistory = [...historyByTick.entries()]
    .sort(([a], [b]) => a - b)
    .map(([tick, returns]) => ({
      tick,
      value: 1000 * returns.reduce((sum, value) => sum + value, 0) / returns.length,
    }))

  return {
    benchmarkValue,
    benchmarkChangePercent,
    benchmarkHistory,
    stocks,
    sectors,
    advancers,
    decliners,
    unchanged: stocks.length - advancers - decliners,
    totalVolume: stocks.reduce((sum, row) => sum + row.dayVolume, 0),
    topGainers: [...stocks].sort((a, b) => b.dayChangePercent - a.dayChangePercent).slice(0, 5),
    topDecliners: [...stocks].sort((a, b) => a.dayChangePercent - b.dayChangePercent).slice(0, 5),
    mostActive: [...stocks].sort((a, b) => b.dayVolume - a.dayVolume).slice(0, 5),
  }
}

export function selectStockCandles(
  state: SimulationControllerState,
  stockId: number,
): Candle[] {
  if (!state.game.stocks.some((stock) => stock.id === stockId)) {
    throw new Error(`Unknown stock ID: ${stockId}`)
  }
  return [...(state.history[String(stockId)] ?? [])]
}
