
import { describe, expect, it } from 'vitest'

import {
  applyTradeFill,
  assertValidPortfolio,
  calculateHoldingUnrealisedPnl,
  calculatePortfolioSummary,
  createPortfolio,
  getAverageCostPaise,
} from '../src/engine/trading/portfolio'

import type { TradeFill } from '../src/engine/trading/orders'

function makeFill(
  overrides: Partial<TradeFill> = {},
): TradeFill {
  return {
    orderId: 'ORD-001',
    stockId: 101,
    side: 'buy',
    quantity: 10,
    pricePaise: 10_000,
    notionalPaise: 100_000,
    executedAt: 100,
    ...overrides,
  }
}

describe('portfolio engine', () => {
  it('creates an empty portfolio', () => {
    const portfolio = createPortfolio()

    expect(portfolio.holdings).toEqual({})
    expect(portfolio.realisedPnlPaise).toBe(0)
    expect(portfolio.appliedOrderIds).toEqual([])
  })

  it('adds shares after a buy', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    expect(portfolio.holdings['101'].quantity).toBe(10)
    expect(portfolio.holdings['101'].totalCostPaise).toBe(100_000)
  })

  it('calculates average purchase cost', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    expect(
      getAverageCostPaise(portfolio.holdings['101']),
    ).toBe(10_000)
  })

  it('calculates weighted average cost after multiple buys', () => {
    let portfolio = createPortfolio()

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'BUY-1',
        quantity: 10,
        pricePaise: 10_000,
        notionalPaise: 100_000,
      }),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'BUY-2',
        quantity: 10,
        pricePaise: 12_000,
        notionalPaise: 120_000,
      }),
    )

    const holding = portfolio.holdings['101']

    expect(holding.quantity).toBe(20)
    expect(holding.totalCostPaise).toBe(220_000)
    expect(getAverageCostPaise(holding)).toBe(11_000)
  })

  it('supports holdings for multiple stocks', () => {
    let portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'BUY-2',
        stockId: 202,
        quantity: 5,
        pricePaise: 20_000,
        notionalPaise: 100_000,
      }),
    )

    expect(Object.keys(portfolio.holdings)).toHaveLength(2)
    expect(portfolio.holdings['101'].quantity).toBe(10)
    expect(portfolio.holdings['202'].quantity).toBe(5)
  })

  it('calculates unrealised profit', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    const pnl = calculateHoldingUnrealisedPnl(
      portfolio.holdings['101'],
      12_000,
    )

    expect(pnl).toBe(20_000)
  })

  it('calculates unrealised loss', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    const pnl = calculateHoldingUnrealisedPnl(
      portfolio.holdings['101'],
      8_000,
    )

    expect(pnl).toBe(-20_000)
  })

  it('calculates zero unrealised P&L when price is unchanged', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    expect(
      calculateHoldingUnrealisedPnl(
        portfolio.holdings['101'],
        10_000,
      ),
    ).toBe(0)
  })

  it('calculates realised profit after selling shares', () => {
    let portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'SELL-1',
        side: 'sell',
        quantity: 5,
        pricePaise: 13_000,
        notionalPaise: 65_000,
      }),
    )

    expect(portfolio.realisedPnlPaise).toBe(15_000)
    expect(portfolio.holdings['101'].quantity).toBe(5)
  })

  it('calculates realised loss after selling shares below cost', () => {
    let portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'SELL-LOSS',
        side: 'sell',
        quantity: 5,
        pricePaise: 8_000,
        notionalPaise: 40_000,
      }),
    )

    expect(portfolio.realisedPnlPaise).toBe(-10_000)
  })

  it('updates remaining cost basis after a partial sale', () => {
    let portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'SELL-PARTIAL',
        side: 'sell',
        quantity: 4,
        pricePaise: 13_000,
        notionalPaise: 52_000,
      }),
    )

    expect(portfolio.holdings['101'].quantity).toBe(6)
    expect(portfolio.holdings['101'].totalCostPaise).toBe(60_000)
  })

  it('removes a holding after all shares are sold', () => {
    let portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'SELL-ALL',
        side: 'sell',
        quantity: 10,
        pricePaise: 11_000,
        notionalPaise: 110_000,
      }),
    )

    expect(portfolio.holdings['101']).toBeUndefined()
    expect(portfolio.realisedPnlPaise).toBe(10_000)
  })

  it('rejects selling more shares than owned', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    expect(() =>
      applyTradeFill(
        portfolio,
        makeFill({
          orderId: 'SELL-TOO-MANY',
          side: 'sell',
          quantity: 11,
          pricePaise: 11_000,
          notionalPaise: 121_000,
        }),
      ),
    ).toThrow('Insufficient shares to execute sell')
  })

  it('does not apply the same trade twice', () => {
    const initial = createPortfolio()
    const fill = makeFill()

    const once = applyTradeFill(initial, fill)
    const twice = applyTradeFill(once, fill)

    expect(twice).toBe(once)
    expect(twice.holdings['101'].quantity).toBe(10)
  })

  it('rejects a trade with an incorrect notional value', () => {
    expect(() =>
      applyTradeFill(
        createPortfolio(),
        makeFill({ notionalPaise: 99_000 }),
      ),
    ).toThrow('Trade value does not match quantity and price')
  })

  it('rejects invalid trade quantities', () => {
    expect(() =>
      applyTradeFill(
        createPortfolio(),
        makeFill({ quantity: 0 }),
      ),
    ).toThrow(RangeError)

    expect(() =>
      applyTradeFill(
        createPortfolio(),
        makeFill({ quantity: 1.5 }),
      ),
    ).toThrow(RangeError)
  })

  it('calculates the complete portfolio summary', () => {
    let portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'SELL-1',
        side: 'sell',
        quantity: 5,
        pricePaise: 12_000,
        notionalPaise: 60_000,
      }),
    )

    const summary = calculatePortfolioSummary(
      portfolio,
      { '101': 13_000 },
    )

    expect(summary.totalInvestedPaise).toBe(50_000)
    expect(summary.marketValuePaise).toBe(65_000)
    expect(summary.realisedPnlPaise).toBe(10_000)
    expect(summary.unrealisedPnlPaise).toBe(15_000)
    expect(summary.totalPnlPaise).toBe(25_000)
  })

  it('requires a market price for every holding', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    expect(() =>
      calculatePortfolioSummary(portfolio, {}),
    ).toThrow('Missing market price')
  })

  it('supports numeric and string stock identifiers', () => {
    let portfolio = applyTradeFill(
      createPortfolio(),
      makeFill({ stockId: 101 }),
    )

    portfolio = applyTradeFill(
      portfolio,
      makeFill({
        orderId: 'STRING-ID',
        stockId: 'ABC',
      }),
    )

    expect(portfolio.holdings['101'].quantity).toBe(10)
    expect(portfolio.holdings['ABC'].quantity).toBe(10)
  })

  it('does not mutate the original portfolio', () => {
    const original = createPortfolio()

    const updated = applyTradeFill(original, makeFill())

    expect(original.holdings).toEqual({})
    expect(updated.holdings['101'].quantity).toBe(10)
    expect(updated).not.toBe(original)
  })

  it('supports JSON serialization and validation', () => {
    const portfolio = applyTradeFill(
      createPortfolio(),
      makeFill(),
    )

    const loaded: unknown = JSON.parse(
      JSON.stringify(portfolio),
    )

    expect(() => assertValidPortfolio(loaded)).not.toThrow()
    expect(loaded).toEqual(portfolio)
  })

  it('rejects invalid portfolio data', () => {
    expect(() => assertValidPortfolio(null)).toThrow()

    expect(() =>
      assertValidPortfolio({
        holdings: {},
        realisedPnlPaise: 0,
        appliedOrderIds: ['DUPLICATE', 'DUPLICATE'],
      }),
    ).toThrow('invalid or duplicate order IDs')
  })
})
