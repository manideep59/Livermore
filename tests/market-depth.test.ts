import { describe, expect, it } from 'vitest'
import { generateStocks } from '../src/engine/market/generator'
import { generateMarketDepth, executeAgainstDepth, type MarketDepthSnapshot } from '../src/engine/market/depth'
import { createWallet } from '../src/engine/trading/wallet'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { cancelTradingOrder, createTradingAccount, placeTradingOrder, processTradingOrders } from '../src/engine/trading/execution'
import { createInitialGameState } from '../src/engine/state'
import { createSimulationController } from '../src/engine/controller'
import { restoreSimulationControllerState, serializeSimulationControllerState } from '../src/engine/persistence'

describe('market depth model', () => {
  it('generates deterministic, correctly ordered bid and ask ladders', () => {
    const stock = generateStocks('depth-test', 1)[0]
    const first = generateMarketDepth('depth-test', stock, 12500, 100)
    const second = generateMarketDepth('depth-test', stock, 12500, 100)
    expect(first).toEqual(second)
    expect(first.bids).toHaveLength(5)
    expect(first.asks).toHaveLength(5)
    expect(first.bids[0].pricePaise).toBeLessThan(first.asks[0].pricePaise)
    expect(first.bids.every((level, index, levels) => index === 0 || levels[index - 1].pricePaise > level.pricePaise)).toBe(true)
    expect(first.asks.every((level, index, levels) => index === 0 || levels[index - 1].pricePaise < level.pricePaise)).toBe(true)
  })

  it('consumes depth in price order and respects limit prices', () => {
    const depth: MarketDepthSnapshot = {
      stockId: 1, midPricePaise: 10000, spreadPaise: 100, generatedAtTick: 1,
      bids: [{ pricePaise: 9950, quantity: 10, orderCount: 2 }],
      asks: [
        { pricePaise: 10050, quantity: 3, orderCount: 1 },
        { pricePaise: 10100, quantity: 5, orderCount: 2 },
      ],
      bidQuantity: 10, askQuantity: 8, imbalance: 2 / 18,
    }
    const result = executeAgainstDepth({ depth, side: 'buy', quantity: 6, limitPricePaise: 10075 })
    expect(result.filledQuantity).toBe(3)
    expect(result.remainingQuantity).toBe(3)
    expect(result.notionalPaise).toBe(30150)
    expect(result.fills).toHaveLength(1)
  })

  it('cancels only the unfilled remainder and releases its remaining cash reservation', () => {
    const stockId = 0
    const account = createTradingAccount(createWallet('beginner'), createPortfolio())
    const placed = placeTradingOrder(account, { stockId, side: 'buy', type: 'market', quantity: 10 }, {
      stockId, pricePaise: 10000, maxBuyPricePaise: 20000,
    }, 10, 'CANCEL-PARTIAL')
    const depth: MarketDepthSnapshot = {
      stockId, midPricePaise: 10000, spreadPaise: 100, generatedAtTick: 10,
      bids: [{ pricePaise: 9950, quantity: 10, orderCount: 1 }],
      asks: [{ pricePaise: 10050, quantity: 4, orderCount: 1 }],
      bidQuantity: 10, askQuantity: 4, imbalance: 6 / 14,
    }
    const partial = processTradingOrders(placed, [{ stockId, pricePaise: 10000, depth }], 10).account
    const cancelled = cancelTradingOrder(partial, 'CANCEL-PARTIAL')
    expect(cancelled.orders[0].status).toBe('cancelled')
    expect(cancelled.orders[0].filledQuantity).toBe(4)
    expect(cancelled.portfolio.holdings['0'].quantity).toBe(4)
    expect(cancelled.wallet.reservedCashPaise).toBe(0)
    expect(cancelled.reservedCashByOrder['CANCEL-PARTIAL']).toBeUndefined()
  })

  it('round-trips partially-filled stock orders through controller persistence', () => {
    const controller = createSimulationController(createInitialGameState('depth-persistence'))
    const stockId = controller.game.stocks[0].id
    const placed = placeTradingOrder(controller.tradingAccount, {
      stockId, side: 'buy', type: 'market', quantity: 10,
    }, { stockId, pricePaise: 10000, maxBuyPricePaise: 20000 }, controller.game.tick, 'PERSIST-PARTIAL')
    const depth: MarketDepthSnapshot = {
      stockId, midPricePaise: 10000, spreadPaise: 100, generatedAtTick: controller.game.tick,
      bids: [{ pricePaise: 9950, quantity: 10, orderCount: 1 }],
      asks: [{ pricePaise: 10050, quantity: 4, orderCount: 1 }],
      bidQuantity: 10, askQuantity: 4, imbalance: 6 / 14,
    }
    const execution = processTradingOrders(placed, [{ stockId, pricePaise: 10000, depth }], controller.game.tick)
    const snapshot = serializeSimulationControllerState({ ...controller, tradingAccount: execution.account })
    const restored = restoreSimulationControllerState(snapshot)
    expect(restored.tradingAccount.orders[0].status).toBe('partially-filled')
    expect(restored.tradingAccount.orders[0].filledQuantity).toBe(4)
    expect(restored.tradingAccount.ledger).toHaveLength(1)
  })

  it('shares one visible liquidity pool across competing orders in price-time order', () => {
    const stockId = 0
    const account = createTradingAccount(createWallet('beginner'), createPortfolio())
    const first = placeTradingOrder(account, { stockId, side: 'buy', type: 'market', quantity: 4 }, {
      stockId, pricePaise: 10000, maxBuyPricePaise: 20000,
    }, 10, 'QUEUE-1')
    const second = placeTradingOrder(first, { stockId, side: 'buy', type: 'market', quantity: 4 }, {
      stockId, pricePaise: 10000, maxBuyPricePaise: 20000,
    }, 10, 'QUEUE-2')
    const depth: MarketDepthSnapshot = {
      stockId, midPricePaise: 10000, spreadPaise: 100, generatedAtTick: 10,
      bids: [{ pricePaise: 9950, quantity: 10, orderCount: 1 }],
      asks: [{ pricePaise: 10050, quantity: 5, orderCount: 1 }],
      bidQuantity: 10, askQuantity: 5, imbalance: 1 / 3,
    }
    const result = processTradingOrders(second, [{ stockId, pricePaise: 10000, depth }], 10)
    expect(result.account.orders.find((order) => order.id === 'QUEUE-1')?.status).toBe('filled')
    expect(result.account.orders.find((order) => order.id === 'QUEUE-2')?.status).toBe('partially-filled')
    expect(result.account.orders.find((order) => order.id === 'QUEUE-2')?.filledQuantity).toBe(1)
    expect(result.account.portfolio.holdings['0'].quantity).toBe(5)
  })

  it('records partial fills and carries the remaining order forward', () => {
    const stockId = 0
    const account = createTradingAccount(createWallet('beginner'), createPortfolio())
    const placed = placeTradingOrder(account, { stockId, side: 'buy', type: 'market', quantity: 10 }, {
      stockId, pricePaise: 10000, maxBuyPricePaise: 20000,
    }, 10, 'DEPTH-ORDER')
    const depth: MarketDepthSnapshot = {
      stockId, midPricePaise: 10000, spreadPaise: 100, generatedAtTick: 10,
      bids: [{ pricePaise: 9950, quantity: 10, orderCount: 1 }],
      asks: [
        { pricePaise: 10050, quantity: 4, orderCount: 1 },
        { pricePaise: 10100, quantity: 2, orderCount: 1 },
      ],
      bidQuantity: 10, askQuantity: 6, imbalance: 4 / 16,
    }
    const first = processTradingOrders(placed, [{ stockId, pricePaise: 10000, depth }], 10)
    expect(first.account.orders[0].status).toBe('partially-filled')
    expect(first.account.orders[0].filledQuantity).toBe(6)
    expect(first.account.orders[0].remainingQuantity).toBe(4)
    expect(first.account.portfolio.holdings['0'].quantity).toBe(6)
    expect(first.account.wallet.reservedCashPaise).toBe(80_000)
    expect(first.fills).toHaveLength(2)

    const nextDepth = { ...depth, generatedAtTick: 11, asks: [{ pricePaise: 10150, quantity: 4, orderCount: 1 }], askQuantity: 4 }
    const second = processTradingOrders(first.account, [{ stockId, pricePaise: 10100, depth: nextDepth }], 11)
    expect(second.account.orders[0].status).toBe('filled')
    expect(second.account.orders[0].filledQuantity).toBe(10)
    expect(second.account.orders[0].remainingQuantity).toBe(0)
    expect(second.account.portfolio.holdings['0'].quantity).toBe(10)
    expect(new Set(second.account.ledger.map((fill) => fill.fillId)).size).toBe(3)
  })
})
