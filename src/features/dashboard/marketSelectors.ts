import type { SimulationControllerState } from '../../engine/controller'
import type { Stock, Quote } from '../../engine/market/types'

export interface MarketMover {
  stock: Stock
  quote: Quote
  changePercent: number
}

export interface Livermore30Snapshot {
  value: number
  changePercent: number
  advancers: number
  decliners: number
  unchanged: number
  movers: MarketMover[]
  topGainers: MarketMover[]
  topDecliners: MarketMover[]
  mostActive: MarketMover[]
  history: { tick: number; value: number }[]
}

/**
 * Livermore 30 is an equal-weighted simulated benchmark.
 * Its base value is 1,000 and each constituent's return is measured
 * against its generated listing price. Constituents remain stable per game seed.
 */
export function selectLivermore30(state: SimulationControllerState): Livermore30Snapshot {
  const primaryStocks = state.game.stocks.filter((stock) => stock.id < 30)
  const movers = primaryStocks.map((stock) => {
    const quote = state.game.quotes.find((item) => item.stockId === stock.id)
    if (!quote) throw new Error(`Missing quote for stock ${stock.id}`)
    return {
      stock,
      quote,
      changePercent: stock.listingPrice === 0 ? 0 : ((quote.price / stock.listingPrice) - 1) * 100,
    }
  })
  const averageReturn = movers.reduce((sum, item) => sum + item.changePercent, 0) / Math.max(movers.length, 1)
  const advancers = movers.filter((item) => item.changePercent > 0).length
  const decliners = movers.filter((item) => item.changePercent < 0).length
  const historyByTick = new Map<number, number[]>()
  for (const stock of primaryStocks) {
    for (const candle of state.history[String(stock.id)] ?? []) {
      const returns = historyByTick.get(candle.startTick) ?? []
      returns.push((candle.close / stock.listingPrice - 1) * 100)
      historyByTick.set(candle.startTick, returns)
    }
  }
  const history = [...historyByTick.entries()].sort((a, b) => a[0] - b[0]).map(([tick, returns]) => ({
    tick,
    value: 1000 * (1 + returns.reduce((sum, value) => sum + value, 0) / returns.length / 100),
  }))
  return {
    value: 1000 * (1 + averageReturn / 100),
    changePercent: averageReturn,
    advancers,
    decliners,
    unchanged: movers.length - advancers - decliners,
    movers,
    topGainers: [...movers].sort((a, b) => b.changePercent - a.changePercent).slice(0, 5),
    topDecliners: [...movers].sort((a, b) => a.changePercent - b.changePercent).slice(0, 5),
    mostActive: [...movers].sort((a, b) => (b.quote.dayHigh - b.quote.dayLow) - (a.quote.dayHigh - a.quote.dayLow)).slice(0, 5),
    history,
  }
}
