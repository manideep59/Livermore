import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../src/engine/state'
import { createSimulationController } from '../src/engine/controller'
import { createMarketHistory } from '../src/engine/market/history'
import { createTradingAccount } from '../src/engine/trading/execution'
import { createWallet } from '../src/engine/trading/wallet'
import { createPortfolio, applyTradeFill } from '../src/engine/trading/portfolio'
import { selectPortfolioAnalytics } from '../src/features/portfolio/portfolioAnalytics'

describe('portfolio analytics selector', () => {
  it('reports the initial account as cash with no holdings or activity', () => {
    const controller = createSimulationController(createInitialGameState('portfolio-empty', { stockCount: 3 }))
    const result = selectPortfolioAnalytics(controller)
    expect(result.startingCapitalPaise).toBe(10_000_000)
    expect(result.availableCashPaise).toBe(10_000_000)
    expect(result.reservedCashPaise).toBe(0)
    expect(result.holdings).toHaveLength(0)
    expect(result.stockAccountValuePaise).toBe(10_000_000)
    expect(result.pendingOrders).toHaveLength(0)
    expect(result.trades).toHaveLength(0)
  })

  it('values holdings from current simulated quotes and calculates sector weights', () => {
    const game = createInitialGameState('portfolio-holding', { stockCount: 3 })
    const stock = game.stocks[0]
    const currentPricePaise = Math.round(game.quotes[0].price * 100)
    const quantity = 10
    const costPricePaise = currentPricePaise - 100
    const portfolio = applyTradeFill(createPortfolio(), {
      orderId: 'buy-1', stockId: stock.id, side: 'buy', quantity,
      pricePaise: costPricePaise, notionalPaise: quantity * costPricePaise,
      executedAt: game.tick,
    })
    const account = createTradingAccount(createWallet('beginner'), portfolio)
    const controller = createSimulationController(game, createMarketHistory(), account)
    const result = selectPortfolioAnalytics(controller)

    expect(result.holdings).toHaveLength(1)
    expect(result.holdings[0].symbol).toBe(stock.symbol)
    expect(result.holdings[0].marketValuePaise).toBe(quantity * currentPricePaise)
    expect(result.holdings[0].unrealisedPnlPaise).toBe(quantity * 100)
    expect(result.allocations[0].sector).toBe(stock.sector)
    expect(result.allocations[0].weightPercent).toBeCloseTo(100)
    expect(result.stockAccountValuePaise).toBe(account.wallet.cashBalancePaise + quantity * currentPricePaise)
  })
})
