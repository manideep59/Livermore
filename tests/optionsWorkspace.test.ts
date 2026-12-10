import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../src/engine/state'
import {
  createSimulationController,
  enableControllerOptions,
  placeControllerOptionOrder,
  cancelControllerOptionOrder,
  placeControllerOptionTrade,
} from '../src/engine/controller'
import { generateOptionChain } from '../src/engine/options/chain'
import { generateOptionExpiryCalendar } from '../src/engine/options/expiry'
import { priceOptionContract } from '../src/engine/options/market'
import { buildStrategyPayoffCurve, calculateStrategyPayoff } from '../src/features/options/optionsAnalytics'

function optionFixture() {
  const game = createInitialGameState('options-workspace-test', { stockCount: 30 })
  const stock = game.stocks[0]
  const quote = game.quotes.find((item) => item.stockId === stock.id)!
  const expiries = generateOptionExpiryCalendar(0, 35, {
    calendarSeed: game.calendarSeed,
    weeklyExpiryWeekday: 3,
    includeMonthlyExpiry: true,
  }).filter((expiry) => expiry.dayIndex * 1440 + 930 > game.tick)
  const chain = generateOptionChain({
    underlyingStockId: stock.id,
    underlyingPricePaise: Math.round(quote.price * 100),
    strikeStepPaise: 500,
    strikesEachSide: 3,
    lotSize: 25,
    expiries: [expiries[0]],
    calendarSeed: game.calendarSeed,
    nowTick: game.tick,
  })
  return { game, stock, quote, contract: chain.contracts[0] }
}

describe('options workspace integration', () => {
  it('prices generated contracts with executable bid/ask and Greeks', () => {
    const { game, stock, quote, contract } = optionFixture()
    const marketQuote = priceOptionContract(contract, {
      underlyingPricePaise: Math.round(quote.price * 100),
      annualizedVolatility: stock.annualVol,
      riskFreeRate: 0.06,
    }, game.tick)

    expect(marketQuote.status).toBe('active')
    expect(marketQuote.bidPricePaise).toBeGreaterThan(0)
    expect(marketQuote.askPricePaise).toBeGreaterThan(marketQuote.bidPricePaise!)
    expect(Number.isFinite(marketQuote.valuation.greeks.delta)).toBe(true)
  })

  it('enables options and executes a market long through the controller', () => {
    const { game, contract } = optionFixture()
    const controller = enableControllerOptions(createSimulationController(game))
    const next = placeControllerOptionTrade(controller, {
      tradeId: 'OPT-TEST-1',
      action: 'open-long',
      contract,
      lots: 1,
    })

    expect(next.optionsAccount?.optionPositions).toHaveLength(1)
    expect(next.optionsAccount?.optionPositions[0].side).toBe('long')
    expect(next.optionsAccount?.optionTradeLedger[0].tradeId).toBe('OPT-TEST-1')
  })

  it('reserves and releases cash for a pending option limit order', () => {
    const { game, contract } = optionFixture()
    const controller = enableControllerOptions(createSimulationController(game))
    const ordered = placeControllerOptionOrder(controller, {
      orderId: 'OPT-LIMIT-1',
      side: 'buy',
      contract,
      lots: 1,
      limitPricePaise: 1000,
    })
    expect(ordered.optionsAccount?.wallet.reservedCashPaise).toBeGreaterThan(0)

    const cancelled = cancelControllerOptionOrder(ordered, 'OPT-LIMIT-1')
    expect(cancelled.optionsAccount?.wallet.reservedCashPaise).toBe(0)
    expect(cancelled.optionOrders?.[0].status).toBe('cancelled')
  })
})

describe('options strategy payoff analytics', () => {
  it('calculates long-call expiry P&L from intrinsic value and premium', () => {
    const pnl = calculateStrategyPayoff([{
      optionType: 'CE',
      side: 'long',
      strikePricePaise: 10000,
      premiumPaise: 1000,
      quantity: 25,
    }], 12000)
    expect(pnl).toBe(25000)
  })

  it('builds a deterministic payoff curve with the requested number of intervals', () => {
    const curve = buildStrategyPayoffCurve([{
      optionType: 'PE',
      side: 'long',
      strikePricePaise: 10000,
      premiumPaise: 500,
      quantity: 25,
    }], 10000, 0.2, 20)
    expect(curve).toHaveLength(21)
    expect(curve[0].underlyingPricePaise).toBe(8000)
    expect(curve[curve.length - 1].underlyingPricePaise).toBe(12000)
  })
})
