import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../src/engine/state'
import { createSimulationController } from '../src/engine/controller'
import { selectPortfolioAnalytics } from '../src/features/portfolio/portfolioAnalytics'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { createTradingAccount } from '../src/engine/trading/execution'
import { createWallet } from '../src/engine/trading/wallet'
import { restoreSimulationControllerState, serializeSimulationControllerState } from '../src/engine/persistence'

describe('expanded portfolio intelligence', () => {
  it('returns a unified cash-only account and neutral risk metrics for a new investor', () => {
    const state = createSimulationController(createInitialGameState('portfolio-intelligence-empty', { stockCount: 4 }))
    const result = selectPortfolioAnalytics(state)
    expect(result.totalAccountEquityPaise).toBe(result.startingCapitalPaise)
    expect(result.totalPnlPaise).toBe(0)
    expect(result.optionValuations).toHaveLength(0)
    expect(result.equityCurve).toHaveLength(0)
    expect(result.dailyPnl).toHaveLength(0)
    expect(result.risk.largestHoldingPercent).toBe(0)
    expect(result.risk.largestSectorPercent).toBe(0)
    expect(result.risk.maxDrawdownPercent).toBe(0)
  })

  it('preserves portfolio analytics across controller snapshot save and restore', () => {
    const state = createSimulationController(createInitialGameState('portfolio-intelligence-restore', { stockCount: 4 }))
    const before = selectPortfolioAnalytics(state)
    const restored = restoreSimulationControllerState(serializeSimulationControllerState(state))
    const after = selectPortfolioAnalytics(restored)
    expect(after.totalAccountEquityPaise).toBe(before.totalAccountEquityPaise)
    expect(after.holdings).toEqual(before.holdings)
    expect(after.optionValuations).toEqual(before.optionValuations)
  })

  it('reconstructs realised stock P&L by execution day using average-cost accounting', () => {
    const game = createInitialGameState('portfolio-intelligence-daily-pnl', { stockCount: 4 })
    const stockId = game.stocks[0].id
    const base = createSimulationController(game)
    const ledger = [
      { orderId: 'buy-a', stockId, side: 'buy' as const, quantity: 10, pricePaise: 1_000, notionalPaise: 10_000, executedAt: 10 },
      { orderId: 'sell-a', stockId, side: 'sell' as const, quantity: 5, pricePaise: 1_200, notionalPaise: 6_000, executedAt: 20 },
    ]
    const account = createTradingAccount(createWallet('beginner'), createPortfolio())
    const state = { ...base, tradingAccount: { ...account, ledger } }
    const result = selectPortfolioAnalytics(state)
    expect(result.dailyPnl).toHaveLength(1)
    expect(result.dailyPnl[0].realisedPnlPaise).toBe(1_000)
  })

  it('keeps stock and options valuation components distinct when no option account exists', () => {
    const state = createSimulationController(createInitialGameState('portfolio-intelligence-stock', { stockCount: 4 }))
    const result = selectPortfolioAnalytics(state)
    expect(result.stockAccountValuePaise).toBe(result.cashBalancePaise + result.holdingsValuePaise)
    expect(result.optionMarketValuePaise).toBe(0)
    expect(result.optionRealisedPnlPaise).toBe(0)
    expect(result.optionUnrealisedPnlPaise).toBe(0)
    expect(result.totalAccountEquityPaise).toBe(result.stockAccountValuePaise)
  })
})
