import { describe, expect, it } from 'vitest'
import { makeTick, tickToParts } from '../src/engine/clock'
import { createInitialGameState } from '../src/engine/state'
import { advanceMinutes as advanceGameMinutes } from '../src/engine/step'
import { priceOptionContract } from '../src/engine/options/market'
import {
  addOptionPosition,
  createOptionsTradingAccount,
} from '../src/engine/trading/optionsExecution'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { createWallet } from '../src/engine/trading/wallet'
import {
  advanceControllerByMinutes,
  attachControllerOptionsAccount,
  createSimulationController,
  enableControllerOptions,
  placeControllerOrder,
  placeControllerOptionOrder,
  placeControllerOptionTrade,
  cancelControllerOptionOrder,
  modifyControllerOptionOrder,
  getControllerOptionOrderHistory,
  assertControllerOptionOrderIntegrity,
  getControllerOptionOrderRemainingLots,
  getControllerOptionExecutionPrice,
} from '../src/engine/controller'
import { getOptionExpiryTick } from '../src/engine/options/contracts'
import type { OptionContract } from '../src/engine/options/contracts'

function contractFor(
  stockId: number,
  expiryDayIndex: number,
  strikePricePaise: number,
  optionType: 'CE' | 'PE' = 'CE',
): OptionContract {
  return {
    id: `controller-${stockId}-${expiryDayIndex}-${strikePricePaise}-${optionType}`,
    underlyingStockId: stockId,
    optionType,
    strikePricePaise,
    expiryDayIndex,
    lotSize: 1,
  }
}

function withLargeOptionsCash(state: ReturnType<typeof enableControllerOptions>) {
  const account = state.optionsAccount!
  const wallet = {
    ...account.wallet,
    cashBalancePaise: 100_000_000_000,
    reservedCashPaise: 0,
  }
  const nextAccount = { ...account, wallet }
  return { ...state, optionsAccount: nextAccount, tradingAccount: nextAccount }
}

describe('controller options integration', () => {
  it('keeps options disabled for stock-only controllers', () => {
    const controller = createSimulationController(createInitialGameState('options-off'))
    const next = advanceControllerByMinutes(controller, 1)
    expect(next.optionsAccount).toBeUndefined()
    expect(next.tradingAccount).toEqual(controller.tradingAccount)
  })

  it('enables an empty options account using the same wallet and portfolio', () => {
    const controller = createSimulationController(createInitialGameState('options-enable'))
    const enabled = enableControllerOptions(controller)
    expect(enabled.optionsAccount).toBeDefined()
    expect(enabled.optionsAccount?.wallet).toEqual(enabled.tradingAccount.wallet)
    expect(enabled.optionsAccount?.portfolio).toEqual(enabled.tradingAccount.portfolio)
    expect(enabled.optionsAccount?.optionPositions).toEqual([])
  })

  it('reprices an open short position and automatically reserves margin', () => {
    const game = createInitialGameState('options-mark-and-margin')
    const stock = game.stocks[0]
    const quote = game.quotes.find((item) => item.stockId === stock.id)!
    const currentPaise = Math.round(quote.price * 100)
    const expiryDayIndex = tickToParts(game.tick).dayIndex + 2
    const contract = contractFor(stock.id, expiryDayIndex, currentPaise)
    let options = createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
    options = addOptionPosition(options, {
      positionId: 'short-mark-test',
      contract,
      side: 'short',
      lots: 1,
      averageEntryPremiumPaise: 100,
      marginReservedPaise: 0,
    })
    const controller = attachControllerOptionsAccount(
      createSimulationController(game),
      options,
    )

    const next = advanceControllerByMinutes(controller, 1)
    const updated = next.optionsAccount!
    const position = updated.optionPositions.find((item) => item.positionId === 'short-mark-test')!

    expect(position.status).toBe('open')
    expect(position.marginReservedPaise).toBeGreaterThan(0)
    expect(updated.wallet.reservedCashPaise).toBeGreaterThan(0)
    expect(next.tradingAccount.wallet).toEqual(updated.wallet)
    expect(next.tradingAccount.portfolio).toEqual(updated.portfolio)
    expect(updated.lastMarginStatus).not.toBeNull()
  })

  it('settles an expiring option on the transition to 15:30 even though the next tick is closed', () => {
    const game = createInitialGameState('options-expiry-controller', {
      startTick: makeTick(2026, 1, 5, 15, 29),
    })
    const stock = game.stocks[0]
    const quote = game.quotes.find((item) => item.stockId === stock.id)!
    const spotPaise = Math.round(quote.price * 100)
    const expiryDayIndex = tickToParts(game.tick).dayIndex
    const contract = contractFor(stock.id, expiryDayIndex, Math.max(1, spotPaise - 100), 'CE')
    expect(getOptionExpiryTick(contract)).toBe(game.tick + 1)

    let options = createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
    options = addOptionPosition(options, {
      positionId: 'expiry-long-test',
      contract,
      side: 'long',
      lots: 1,
      averageEntryPremiumPaise: 50,
    })
    const controller = attachControllerOptionsAccount(
      createSimulationController(game),
      options,
    )

    const next = advanceControllerByMinutes(controller, 1)
    const settled = next.optionsAccount!.optionPositions.find(
      (item) => item.positionId === 'expiry-long-test',
    )!
    expect(next.game.tick).toBe(getOptionExpiryTick(contract))
    expect(settled.status).toBe('settled')
    expect(next.optionsAccount!.optionSettlements).toHaveLength(1)
    expect(next.optionsAccount!.settledOptionPositionIds).toContain('expiry-long-test')
    expect(next.tradingAccount.wallet).toEqual(next.optionsAccount!.wallet)
  })

  it('synchronizes stock order fills into the options account wallet and portfolio', () => {
    const game = createInitialGameState('options-stock-sync')
    const controller = enableControllerOptions(createSimulationController(game))
    const stock = game.stocks[0]
    const placed = placeControllerOrder(controller, {
      stockId: stock.id,
      side: 'buy',
      type: 'market',
      quantity: 1,
    }, 'options-sync-stock-buy')
    expect(placed.optionsAccount?.orders[0].status).toBe('pending')
    expect(placed.optionsAccount?.wallet).toEqual(placed.tradingAccount.wallet)

    const next = advanceControllerByMinutes(placed, 1)
    expect(next.tradingAccount.orders[0].status).toBe('filled')
    expect(next.optionsAccount?.orders[0].status).toBe('filled')
    expect(next.optionsAccount?.wallet).toEqual(next.tradingAccount.wallet)
    expect(next.optionsAccount?.portfolio).toEqual(next.tradingAccount.portfolio)
    expect(next.optionsAccount?.portfolio.holdings[String(stock.id)].quantity).toBe(1)
  })
})

describe('controller option trade APIs', () => {
  it('opens and closes a long option using the current simulated premium', async () => {
    const { placeControllerOptionTrade } = await import('../src/engine/controller')
    const game = createInitialGameState('controller-option-long-api')
    const stock = game.stocks[0]
    const spotPaise = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(
      stock.id,
      tickToParts(game.tick).dayIndex + 2,
      spotPaise,
      'CE',
    )
    const enabled = enableControllerOptions(createSimulationController(game))
    const opened = placeControllerOptionTrade(enabled, {
      tradeId: 'controller-long-open',
      action: 'open-long',
      contract,
      lots: 1,
    })
    const positionId = 'option-position:controller-long-open'
    const position = opened.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!
    expect(position.status).toBe('open')
    expect(position.side).toBe('long')
    expect(opened.optionsAccount!.optionTradeLedger).toHaveLength(1)
    expect(opened.tradingAccount.wallet).toEqual(opened.optionsAccount!.wallet)

    const closed = placeControllerOptionTrade(opened, {
      tradeId: 'controller-long-close',
      action: 'close-long',
      contract,
      lots: 1,
      positionId,
    })
    expect(closed.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!.status).toBe('closed')
    expect(closed.optionsAccount!.optionTradeLedger).toHaveLength(2)
    expect(closed.optionsAccount!.optionTradeLedger[1].realisedPnlPaise).toBeDefined()
  })

  it('opens and closes a short option while reserving and releasing margin', async () => {
    const { placeControllerOptionTrade } = await import('../src/engine/controller')
    const game = createInitialGameState('controller-option-short-api')
    const stock = game.stocks[0]
    const spotPaise = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(
      stock.id,
      tickToParts(game.tick).dayIndex + 2,
      spotPaise,
      'PE',
    )
    const enabled = enableControllerOptions(createSimulationController(game))
    const opened = placeControllerOptionTrade(enabled, {
      tradeId: 'controller-short-open',
      action: 'open-short',
      contract,
      lots: 1,
    })
    const positionId = 'option-position:controller-short-open'
    const openedPosition = opened.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!
    expect(openedPosition.side).toBe('short')
    expect(openedPosition.marginReservedPaise).toBeGreaterThan(0)
    expect(opened.optionsAccount!.wallet.reservedCashPaise).toBeGreaterThan(0)

    const closed = placeControllerOptionTrade(opened, {
      tradeId: 'controller-short-close',
      action: 'close-short',
      contract,
      lots: 1,
      positionId,
    })
    expect(closed.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!.status).toBe('closed')
    expect(closed.optionsAccount!.wallet.reservedCashPaise).toBe(0)
    expect(closed.optionsAccount!.optionTradeLedger).toHaveLength(2)
  })

  it('rejects option trades when options have not been enabled', async () => {
    const { placeControllerOptionTrade } = await import('../src/engine/controller')
    const game = createInitialGameState('controller-option-api-disabled')
    const stock = game.stocks[0]
    const spotPaise = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spotPaise)
    const controller = createSimulationController(game)
    expect(() => placeControllerOptionTrade(controller, {
      tradeId: 'disabled-option-trade',
      action: 'open-long',
      contract,
      lots: 1,
    })).toThrow('Options are not enabled')
  })
})


describe('controller option limit orders', () => {
  it('reserves premium for a BUY limit and fills when the simulated premium is within the limit', () => {
    const game = createInitialGameState('option-limit-buy')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-buy-limit-1',
      side: 'buy',
      contract,
      lots: 1,
      limitPricePaise: 100_000,
    })
    expect(placed.optionsAccount!.wallet.reservedCashPaise).toBe(100_000)
    const next = advanceControllerByMinutes(placed, 1)
    expect(next.optionOrders?.[0].status).toBe('filled')
    expect(next.optionsAccount!.optionPositions).toHaveLength(1)
    expect(next.optionsAccount!.wallet.reservedCashPaise).toBe(0)
    expect(next.optionsAccount!.optionTradeLedger).toHaveLength(1)
    const advancedGame = advanceGameMinutes(game, 1)
    const advancedStock = advancedGame.stocks.find((item) => item.id === stock.id)!
    const advancedSpot = Math.round(advancedGame.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const expectedQuote = priceOptionContract(contract, {
      underlyingPricePaise: advancedSpot,
      annualizedVolatility: advancedStock.annualVol,
      riskFreeRate: 0.06,
    }, advancedGame.tick)
    expect(next.optionOrders?.[0].fills[0].referencePremiumPaise).toBe(expectedQuote.askPricePaise)
  })

  it('cancels a pending BUY limit and releases its reserved premium', () => {
    const game = createInitialGameState('option-limit-cancel')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-buy-cancel-1',
      side: 'buy',
      contract,
      lots: 1,
      limitPricePaise: 100_000,
    })
    const cancelled = cancelControllerOptionOrder(placed, 'option-buy-cancel-1')
    expect(cancelled.optionOrders?.[0].status).toBe('cancelled')
    expect(cancelled.optionsAccount!.wallet.reservedCashPaise).toBe(0)
  })

  it('requires an existing long position and reserves its lots for a SELL limit', async () => {
    const game = createInitialGameState('option-limit-sell')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const opened = (await import('../src/engine/controller')).placeControllerOptionTrade(enabled, {
      tradeId: 'option-sell-open',
      action: 'open-long',
      contract,
      lots: 2,
    })
    const positionId = 'option-position:option-sell-open'
    const placed = placeControllerOptionOrder(opened, {
      orderId: 'option-sell-limit-1',
      side: 'sell',
      contract,
      lots: 1,
      limitPricePaise: 1,
      positionId,
    })
    expect(placed.optionOrders?.[0].status).toBe('pending')
    expect(() => placeControllerOptionOrder(placed, {
      orderId: 'option-sell-limit-too-many',
      side: 'sell',
      contract,
      lots: 2,
      limitPricePaise: 1,
      positionId,
    })).toThrow('Insufficient unreserved long option lots')
  })
})


describe('controller short-option limit orders', () => {
  it('reserves margin and fills a short limit when premium reaches the limit', () => {
    const game = createInitialGameState('option-limit-short-fill')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot, 'PE')
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-short-limit-1',
      side: 'short',
      contract,
      lots: 1,
      limitPricePaise: 1,
    })

    const reservedMargin = placed.reservedOptionMarginByOrder?.['option-short-limit-1'] ?? 0
    expect(reservedMargin).toBeGreaterThan(0)
    expect(placed.optionsAccount!.wallet.reservedCashPaise).toBe(reservedMargin)

    const next = advanceControllerByMinutes(placed, 1)
    expect(next.optionOrders?.[0].status).toBe('filled')
    expect(next.optionsAccount!.optionPositions).toHaveLength(1)
    expect(next.optionsAccount!.optionPositions[0].side).toBe('short')
    const advancedGame = advanceGameMinutes(game, 1)
    const advancedStock = advancedGame.stocks.find((item) => item.id === stock.id)!
    const advancedSpot = Math.round(advancedGame.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const expectedQuote = priceOptionContract(contract, {
      underlyingPricePaise: advancedSpot,
      annualizedVolatility: advancedStock.annualVol,
      riskFreeRate: 0.06,
    }, advancedGame.tick)
    expect(next.optionOrders?.[0].fills[0].referencePremiumPaise).toBe(expectedQuote.bidPricePaise)
    expect(next.optionsAccount!.optionPositions[0].marginReservedPaise).toBeGreaterThan(0)
    expect(next.reservedOptionMarginByOrder?.['option-short-limit-1']).toBeUndefined()
    expect(next.tradingAccount.wallet).toEqual(next.optionsAccount!.wallet)
  })

  it('cancels a pending short limit and releases its reserved margin', () => {
    const game = createInitialGameState('option-limit-short-cancel')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-short-cancel-1',
      side: 'short',
      contract,
      lots: 1,
      limitPricePaise: 1,
    })
    const reserved = placed.reservedOptionMarginByOrder?.['option-short-cancel-1'] ?? 0
    expect(reserved).toBeGreaterThan(0)

    const cancelled = cancelControllerOptionOrder(placed, 'option-short-cancel-1')
    expect(cancelled.optionOrders?.[0].status).toBe('cancelled')
    expect(cancelled.optionsAccount!.wallet.reservedCashPaise).toBe(0)
    expect(cancelled.reservedOptionMarginByOrder?.['option-short-cancel-1']).toBeUndefined()
  })

  it('rejects a short limit when the wallet cannot reserve its margin', () => {
    const game = createInitialGameState('option-limit-short-insufficient')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const base = enableControllerOptions(createSimulationController(game))
    const poorWallet = { ...base.optionsAccount!.wallet, cashBalancePaise: 100, reservedCashPaise: 0 }
    const poorAccount = { ...base.optionsAccount!, wallet: poorWallet }
    const poorState = { ...base, optionsAccount: poorAccount, tradingAccount: poorAccount }

    expect(() => placeControllerOptionOrder(poorState, {
      orderId: 'option-short-insufficient-1',
      side: 'short',
      contract,
      lots: 1,
      limitPricePaise: 1,
    })).toThrow('Insufficient available cash to reserve')
  })

  it('releases reserved short margin when the contract expires before execution', () => {
    const game = createInitialGameState('option-limit-short-expiry', {
      startTick: makeTick(2026, 1, 5, 15, 29),
    })
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex, spot, 'CE')
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-short-expiry-1',
      side: 'short',
      contract,
      lots: 1,
      limitPricePaise: 1,
    })
    expect(placed.optionsAccount!.wallet.reservedCashPaise).toBeGreaterThan(0)

    const next = advanceControllerByMinutes(placed, 1)
    expect(next.optionOrders?.[0].status).toBe('cancelled')
    expect(next.optionOrders?.[0].rejectionReason).toBe('Contract expired before execution')
    expect(next.optionsAccount!.wallet.reservedCashPaise).toBe(0)
    expect(next.reservedOptionMarginByOrder?.['option-short-expiry-1']).toBeUndefined()
  })

})


describe('controller option order lifecycle', () => {
  it('modifies a pending BUY limit and adjusts its premium reservation', () => {
    const game = createInitialGameState('option-order-modify-buy')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-buy-modify-1', side: 'buy', contract, lots: 1, limitPricePaise: 100_000,
    })
    const modified = modifyControllerOptionOrder(placed, 'option-buy-modify-1', {
      lots: 2, limitPricePaise: 125_000,
    })
    expect(modified.optionOrders?.[0]).toMatchObject({ lots: 2, limitPricePaise: 125_000, status: 'pending' })
    expect(modified.reservedOptionCashByOrder?.['option-buy-modify-1']).toBe(2 * contract.lotSize * 125_000)
    expect(modified.optionsAccount!.wallet.reservedCashPaise).toBe(2 * contract.lotSize * 125_000)
    expect(() => assertControllerOptionOrderIntegrity(modified)).not.toThrow()
  })

  it('leaves a BUY order unchanged when an increased reservation cannot be funded', () => {
    const game = createInitialGameState('option-order-modify-buy-fail')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-buy-modify-fail', side: 'buy', contract, lots: 1, limitPricePaise: 100,
    })
    const before = placed.optionsAccount!.wallet
    expect(() => modifyControllerOptionOrder(placed, 'option-buy-modify-fail', {
      limitPricePaise: 9_999_999_999,
    })).toThrow()
    expect(placed.optionOrders?.[0].limitPricePaise).toBe(100)
    expect(placed.optionsAccount!.wallet).toEqual(before)
  })

  it('recalculates pending short margin when its lot quantity changes', () => {
    const game = createInitialGameState('option-order-modify-short')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot, 'PE')
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-short-modify-1', side: 'short', contract, lots: 1, limitPricePaise: 100,
    })
    const before = placed.reservedOptionMarginByOrder?.['option-short-modify-1'] ?? 0
    const modified = modifyControllerOptionOrder(placed, 'option-short-modify-1', { lots: 2 })
    const after = modified.reservedOptionMarginByOrder?.['option-short-modify-1'] ?? 0
    expect(after).toBeGreaterThan(before)
    expect(modified.optionOrders?.[0].lots).toBe(2)
    expect(modified.optionsAccount!.wallet.reservedCashPaise).toBe(after)
    expect(() => assertControllerOptionOrderIntegrity(modified)).not.toThrow()
  })

  it('enforces unreserved long lots when modifying a pending SELL order', async () => {
    const game = createInitialGameState('option-order-modify-sell')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const opened = (await import('../src/engine/controller')).placeControllerOptionTrade(enabled, {
      tradeId: 'option-order-modify-sell-open', action: 'open-long', contract, lots: 2,
    })
    const positionId = 'option-position:option-order-modify-sell-open'
    const placed = placeControllerOptionOrder(opened, {
      orderId: 'option-sell-modify-1', side: 'sell', contract, lots: 1,
      limitPricePaise: 100, positionId,
    })
    expect(() => modifyControllerOptionOrder(placed, 'option-sell-modify-1', { lots: 3 }))
      .toThrow('Insufficient unreserved long option lots')
    const modified = modifyControllerOptionOrder(placed, 'option-sell-modify-1', { lots: 2 })
    expect(modified.optionOrders?.[0].lots).toBe(2)
    expect(() => assertControllerOptionOrderIntegrity(modified)).not.toThrow()
  })

  it('retains terminal orders in history and detects reservation inconsistencies', () => {
    const game = createInitialGameState('option-order-history')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-history-1', side: 'buy', contract, lots: 1, limitPricePaise: 100,
    })
    const cancelled = cancelControllerOptionOrder(placed, 'option-history-1')
    expect(getControllerOptionOrderHistory(cancelled).map((order) => order.id)).toEqual(['option-history-1'])
    expect(() => assertControllerOptionOrderIntegrity(cancelled)).not.toThrow()
    const corrupted = {
      ...cancelled,
      reservedOptionCashByOrder: { 'option-history-1': 100 },
    }
    expect(() => assertControllerOptionOrderIntegrity(corrupted)).toThrow('Terminal option order retains a reservation')
  })

  it('initializes requested, filled and remaining lots for a new order', () => {
    const game = createInitialGameState('option-order-fill-model-new')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-fill-model-new', side: 'buy', contract, lots: 3, limitPricePaise: 100,
    })
    expect(placed.optionOrders?.[0]).toMatchObject({
      lots: 3, filledLots: 0, remainingLots: 3, fills: [], status: 'pending',
    })
    expect(() => assertControllerOptionOrderIntegrity(placed)).not.toThrow()
  })

  it('records a complete execution as one fill with zero remaining lots', () => {
    const game = createInitialGameState('option-order-fill-model-complete')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-fill-model-complete', side: 'buy', contract, lots: 2, limitPricePaise: 100_000,
    })
    const advanced = advanceControllerByMinutes(placed, 1)
    const order = advanced.optionOrders?.[0]
    expect(order?.status).toBe('filled')
    expect(order).toMatchObject({ lots: 2, filledLots: 2, remainingLots: 0 })
    expect(order?.fills).toHaveLength(1)
    expect(order?.fills[0]).toMatchObject({
      fillId: 'option-fill-model-complete:fill:1',
      lots: 2,
      quantity: 2 * contract.lotSize,
      executedAtTick: advanced.game.tick,
    })
    expect(() => assertControllerOptionOrderIntegrity(advanced)).not.toThrow()
  })

  it('rejects inconsistent filled and remaining lot totals', () => {
    const game = createInitialGameState('option-order-fill-model-corrupt')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-fill-model-corrupt', side: 'buy', contract, lots: 2, limitPricePaise: 100,
    })
    const corrupted = {
      ...placed,
      optionOrders: placed.optionOrders?.map((order) => ({
        ...order, filledLots: 1, remainingLots: 2,
      })),
    }
    expect(() => assertControllerOptionOrderIntegrity(corrupted)).toThrow('Invalid filled/remaining lots')
  })

  it('rejects fill records whose total does not match filled lots', () => {
    const game = createInitialGameState('option-order-fill-model-fill-corrupt')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-fill-model-fill-corrupt', side: 'buy', contract, lots: 1, limitPricePaise: 100,
    })
    const corrupted = {
      ...placed,
      optionOrders: placed.optionOrders?.map((order) => ({
        ...order,
        filledLots: 1,
        remainingLots: 0,
        fills: [{
          fillId: 'bad-fill', lots: 2, quantity: 2 * contract.lotSize,
          premiumPaise: 100, notionalPaise: 200, executedAtTick: game.tick,
        }],
      })),
    }
    expect(() => assertControllerOptionOrderIntegrity(corrupted)).toThrow('Option fill total does not match filled lots')
  })

  it('exposes remaining lots without mutating the order', () => {
    const game = createInitialGameState('option-order-fill-model-remaining')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = enableControllerOptions(createSimulationController(game))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-fill-model-remaining', side: 'buy', contract, lots: 4, limitPricePaise: 100,
    })
    const order = placed.optionOrders![0]
    expect(getControllerOptionOrderRemainingLots(order)).toBe(4)
    expect(order.filledLots).toBe(0)
  })

})


describe('controller option partial fills', () => {
  it('partially fills a large BUY order and keeps the remaining premium reserved', () => {
    const game = createInitialGameState('option-partial-buy')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-partial-buy-1', side: 'buy', contract, lots: 100_000, limitPricePaise: 100_000,
    })

    const next = advanceControllerByMinutes(placed, 1)
    const order = next.optionOrders![0]
    expect(order.status).toBe('partially-filled')
    expect(order.filledLots).toBeGreaterThan(0)
    expect(order.remainingLots).toBeGreaterThan(0)
    expect(order.filledLots + order.remainingLots).toBe(order.lots)
    expect(order.fills).toHaveLength(1)
    expect(next.optionsAccount!.optionPositions[0].lots).toBe(order.filledLots)
    expect(next.reservedOptionCashByOrder?.[order.id]).toBe(order.remainingLots * contract.lotSize * order.limitPricePaise)
    expect(next.optionsAccount!.wallet.reservedCashPaise).toBe(next.reservedOptionCashByOrder?.[order.id])
    expect(() => assertControllerOptionOrderIntegrity(next)).not.toThrow()
  })

  it('cancels a partially-filled BUY remainder, releases its cash reservation, and preserves completed fills', () => {
    const game = createInitialGameState('option-partial-buy-cancel')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-partial-buy-cancel-1', side: 'buy', contract, lots: 100_000, limitPricePaise: 100_000,
    })
    const partiallyFilled = advanceControllerByMinutes(placed, 1)
    const before = partiallyFilled.optionOrders![0]
    expect(before.status).toBe('partially-filled')
    expect(partiallyFilled.reservedOptionCashByOrder?.[before.id]).toBeGreaterThan(0)

    const cancelled = cancelControllerOptionOrder(partiallyFilled, before.id)
    const after = cancelled.optionOrders![0]
    expect(after.status).toBe('cancelled')
    expect(after.filledLots).toBe(before.filledLots)
    expect(after.remainingLots).toBe(before.remainingLots)
    expect(after.fills).toEqual(before.fills)
    expect(cancelled.optionsAccount!.optionPositions[0].lots).toBe(before.filledLots)
    expect(cancelled.reservedOptionCashByOrder?.[before.id]).toBeUndefined()
    expect(cancelled.optionsAccount!.wallet.reservedCashPaise).toBe(0)
    expect(() => assertControllerOptionOrderIntegrity(cancelled)).not.toThrow()
  })

  it('partially closes a long position and preserves the remaining position lots', () => {
    const game = createInitialGameState('option-partial-sell')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const opened = placeControllerOptionTrade(enabled, {
      tradeId: 'option-partial-sell-open', action: 'open-long', contract, lots: 100_000,
    })
    const positionId = 'option-position:option-partial-sell-open'
    const placed = placeControllerOptionOrder(opened, {
      orderId: 'option-partial-sell-1', side: 'sell', contract, lots: 100_000,
      limitPricePaise: 1, positionId,
    })

    const next = advanceControllerByMinutes(placed, 1)
    const order = next.optionOrders![0]
    const position = next.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!
    expect(order.status).toBe('partially-filled')
    expect(order.filledLots).toBeGreaterThan(0)
    expect(order.remainingLots).toBeGreaterThan(0)
    expect(position.lots).toBe(100_000 - order.filledLots)
    expect(order.fills[0].lots).toBe(order.filledLots)
    expect(() => assertControllerOptionOrderIntegrity(next)).not.toThrow()
  })

  it('cancels a partially-filled SELL remainder and makes the unfilled position lots available again', () => {
    const game = createInitialGameState('option-partial-sell-cancel')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const opened = placeControllerOptionTrade(enabled, {
      tradeId: 'option-partial-sell-cancel-open', action: 'open-long', contract, lots: 100_000,
    })
    const positionId = 'option-position:option-partial-sell-cancel-open'
    const placed = placeControllerOptionOrder(opened, {
      orderId: 'option-partial-sell-cancel-1', side: 'sell', contract, lots: 100_000,
      limitPricePaise: 1, positionId,
    })
    const partiallyFilled = advanceControllerByMinutes(placed, 1)
    const before = partiallyFilled.optionOrders![0]
    const positionBefore = partiallyFilled.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!
    expect(before.status).toBe('partially-filled')

    const cancelled = cancelControllerOptionOrder(partiallyFilled, before.id)
    const after = cancelled.optionOrders![0]
    const positionAfter = cancelled.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!
    expect(after.status).toBe('cancelled')
    expect(after.filledLots).toBe(before.filledLots)
    expect(after.fills).toEqual(before.fills)
    expect(positionAfter.lots).toBe(positionBefore.lots)
    const replacement = placeControllerOptionOrder(cancelled, {
      orderId: 'option-partial-sell-cancel-replacement', side: 'sell', contract,
      lots: positionAfter.lots, limitPricePaise: 1, positionId,
    })
    expect(replacement.optionOrders!.find((item) => item.id === 'option-partial-sell-cancel-replacement')?.status).toBe('pending')
    expect(() => assertControllerOptionOrderIntegrity(replacement)).not.toThrow()
  })

  it('partially opens a short position and recalculates margin for the remaining order', () => {
    const game = createInitialGameState('option-partial-short')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot, 'PE')
    const enabled = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-partial-short-1', side: 'short', contract, lots: 100_000, limitPricePaise: 1,
    })
    const next = advanceControllerByMinutes(placed, 1)
    const order = next.optionOrders![0]
    const position = next.optionsAccount!.optionPositions.find((item) => item.status === 'open' && item.side === 'short')!

    expect(order.status).toBe('partially-filled')
    expect(order.filledLots).toBeGreaterThan(0)
    expect(order.remainingLots).toBeGreaterThan(0)
    expect(position.lots).toBe(order.filledLots)
    expect(position.marginReservedPaise).toBeGreaterThan(0)
    expect(next.reservedOptionMarginByOrder?.[order.id]).toBeGreaterThan(0)
    expect(next.optionsAccount!.wallet.reservedCashPaise).toBe(
      position.marginReservedPaise! + next.reservedOptionMarginByOrder![order.id],
    )
    expect(() => assertControllerOptionOrderIntegrity(next)).not.toThrow()
  })

  it('cancels a partially-filled SHORT remainder and releases only the remaining order margin', () => {
    const game = createInitialGameState('option-partial-short-cancel')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot, 'PE')
    const enabled = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-partial-short-cancel-1', side: 'short', contract, lots: 100_000, limitPricePaise: 1,
    })
    const partiallyFilled = advanceControllerByMinutes(placed, 1)
    const before = partiallyFilled.optionOrders![0]
    const positionBefore = partiallyFilled.optionsAccount!.optionPositions.find((item) => item.status === 'open' && item.side === 'short')!
    const positionMargin = positionBefore.marginReservedPaise!
    const remainderMargin = partiallyFilled.reservedOptionMarginByOrder?.[before.id] ?? 0
    expect(before.status).toBe('partially-filled')
    expect(remainderMargin).toBeGreaterThan(0)

    const cancelled = cancelControllerOptionOrder(partiallyFilled, before.id)
    const after = cancelled.optionOrders![0]
    const positionAfter = cancelled.optionsAccount!.optionPositions.find((item) => item.positionId === positionBefore.positionId)!
    expect(after.status).toBe('cancelled')
    expect(after.filledLots).toBe(before.filledLots)
    expect(after.fills).toEqual(before.fills)
    expect(positionAfter.lots).toBe(positionBefore.lots)
    expect(positionAfter.marginReservedPaise).toBe(positionMargin)
    expect(cancelled.reservedOptionMarginByOrder?.[before.id]).toBeUndefined()
    expect(cancelled.optionsAccount!.wallet.reservedCashPaise).toBe(positionMargin)
    expect(() => assertControllerOptionOrderIntegrity(cancelled)).not.toThrow()
  })

  it('produces identical partial fills for the same seed and order sequence', () => {
    const game = createInitialGameState('option-partial-determinism')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const makePlaced = () => placeControllerOptionOrder(
      withLargeOptionsCash(enableControllerOptions(createSimulationController(game))),
      { orderId: 'option-partial-deterministic-1', side: 'buy', contract, lots: 100_000, limitPricePaise: 100_000 },
    )
    const first = advanceControllerByMinutes(makePlaced(), 1).optionOrders![0]
    const second = advanceControllerByMinutes(makePlaced(), 1).optionOrders![0]
    expect(first.fills).toEqual(second.fills)
    expect(first.filledLots).toBe(second.filledLots)
    expect(first.remainingLots).toBe(second.remainingLots)
  })
})


describe('controller option execution pricing and matching', () => {
  it('applies deterministic adverse slippage and rounds execution premiums to 5 paise ticks', () => {
    const common = {
      seed: 'option-slippage-deterministic',
      orderId: 'slippage-order-1',
      referencePremiumPaise: 1_000,
      fillLots: 2,
      availableLots: 10,
      fillSequence: 1,
      executedAtTick: makeTick(2026, 1, 5, 9, 16),
    }
    const buy = getControllerOptionExecutionPrice({ ...common, side: 'buy', limitPricePaise: 2_000 })
    const sell = getControllerOptionExecutionPrice({ ...common, side: 'sell', limitPricePaise: 900 })
    const short = getControllerOptionExecutionPrice({ ...common, side: 'short', limitPricePaise: 900 })

    expect(buy.premiumPaise).toBeGreaterThan(common.referencePremiumPaise)
    expect(sell.premiumPaise).toBeLessThan(common.referencePremiumPaise)
    expect(short).toEqual(sell)
    expect(buy.premiumPaise % 5).toBe(0)
    expect(sell.premiumPaise % 5).toBe(0)
    expect(buy.slippagePaise).toBe(buy.premiumPaise - common.referencePremiumPaise)
    expect(sell.slippagePaise).toBe(common.referencePremiumPaise - sell.premiumPaise)
  })

  it('never executes a BUY above its limit or a SELL/SHORT below its limit', () => {
    const common = {
      seed: 'option-slippage-limit-bound',
      referencePremiumPaise: 100,
      fillLots: 5,
      availableLots: 5,
      fillSequence: 1,
      executedAtTick: makeTick(2026, 1, 5, 9, 16),
    }
    const buy = getControllerOptionExecutionPrice({
      ...common, orderId: 'limit-buy', side: 'buy', limitPricePaise: 102,
    })
    const sell = getControllerOptionExecutionPrice({
      ...common, orderId: 'limit-sell', side: 'sell', limitPricePaise: 98,
    })
    const short = getControllerOptionExecutionPrice({
      ...common, orderId: 'limit-short', side: 'short', limitPricePaise: 98,
    })
    expect(buy.premiumPaise).toBeLessThanOrEqual(102)
    expect(sell.premiumPaise).toBeGreaterThanOrEqual(98)
    expect(short.premiumPaise).toBeGreaterThanOrEqual(98)
    expect(buy.premiumPaise % 5).toBe(0)
    expect(sell.premiumPaise % 5).toBe(0)
    expect(short.premiumPaise % 5).toBe(0)
  })

  it('records the actual execution premium and slippage in the fill and position ledger', () => {
    const game = createInitialGameState('option-execution-price-record')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const enabled = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const placed = placeControllerOptionOrder(enabled, {
      orderId: 'option-execution-price-record-1', side: 'buy', contract, lots: 1,
      limitPricePaise: 100_000,
    })
    const next = advanceControllerByMinutes(placed, 1)
    const order = next.optionOrders![0]
    const fill = order.fills[0]
    const position = next.optionsAccount!.optionPositions[0]

    expect(order.status).toBe('filled')
    expect(fill.referencePremiumPaise).toBeGreaterThan(0)
    expect(fill.premiumPaise).toBeGreaterThanOrEqual(fill.referencePremiumPaise!)
    expect(fill.slippagePaise).toBe(fill.premiumPaise - fill.referencePremiumPaise!)
    expect(position.averageEntryPremiumPaise).toBe(fill.premiumPaise)
    const tradeRecord = next.optionsAccount!.optionTradeLedger[0]
    expect(tradeRecord.tradeId).toBe(fill.fillId)
    expect(tradeRecord.orderId).toBe(order.id)
    expect(tradeRecord.fillId).toBe(fill.fillId)
    expect(tradeRecord.contractId).toBe(contract.id)
    expect(tradeRecord.action).toBe('open-long')
    expect(tradeRecord.lots).toBe(fill.lots)
    expect(tradeRecord.quantity).toBe(fill.quantity)
    expect(tradeRecord.premiumPaise).toBe(fill.premiumPaise)
    expect(tradeRecord.notionalPaise).toBe(fill.notionalPaise)
    expect(tradeRecord.executedAtTick).toBe(fill.executedAtTick)
    expect(tradeRecord.referencePremiumPaise).toBe(fill.referencePremiumPaise)
    expect(tradeRecord.slippagePaise).toBe(fill.slippagePaise)
    expect(() => assertControllerOptionOrderIntegrity(next)).not.toThrow()
  })

  it('matches same-tick orders by creation time and order ID, independent of array order', () => {
    const game = createInitialGameState('option-matching-priority')
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spot)
    const base = withLargeOptionsCash(enableControllerOptions(createSimulationController(game)))
    const withZ = placeControllerOptionOrder(base, {
      orderId: 'z-order', side: 'buy', contract, lots: 1, limitPricePaise: 100_000,
    })
    const withBoth = placeControllerOptionOrder(withZ, {
      orderId: 'a-order', side: 'buy', contract, lots: 1, limitPricePaise: 100_000,
    })
    const reversed = { ...withBoth, optionOrders: [...withBoth.optionOrders!].reverse() }

    const first = advanceControllerByMinutes(withBoth, 1)
    const second = advanceControllerByMinutes(reversed, 1)
    const firstTradeIds = first.optionsAccount!.optionTradeLedger.map((fill) => fill.tradeId)
    const secondTradeIds = second.optionsAccount!.optionTradeLedger.map((fill) => fill.tradeId)
    expect(firstTradeIds).toEqual(['a-order:fill:1', 'z-order:fill:1'])
    expect(secondTradeIds).toEqual(firstTradeIds)
    expect(first.optionOrders?.map((order) => [order.id, order.fills])).toEqual(
      second.optionOrders?.map((order) => [order.id, order.fills]),
    )
  })
})
