import { describe, expect, it } from 'vitest'

import { makeTick } from '../src/engine/clock'
import { createInitialGameState } from '../src/engine/state'
import {
  addControllerOcoPair,
  advanceControllerByMinutes,
  cancelControllerAutomationRule,
  createSimulationController,
} from '../src/engine/controller'
import { createTradingAccount } from '../src/engine/trading/execution'
import { createWallet } from '../src/engine/trading/wallet'
import { applyTradeFill, createPortfolio } from '../src/engine/trading/portfolio'
import {
  createStopLossRule,
  createTakeProfitRule,
} from '../src/engine/trading/automation'

function makeController(seed: string, startTick?: number) {
  const game = createInitialGameState(
    seed,
    startTick === undefined ? undefined : { startTick },
  )
  const stock = game.stocks[0]
  const quote = game.quotes.find((item) => item.stockId === stock.id)!
  const pricePaise = Math.round(quote.price * 100)

  const portfolio = applyTradeFill(createPortfolio(), {
    orderId: 'seed-position',
    stockId: stock.id,
    side: 'buy',
    quantity: 5,
    pricePaise,
    notionalPaise: pricePaise * 5,
    executedAt: game.tick,
  })

  const account = createTradingAccount(createWallet('beginner'), portfolio)

  return {
    controller: createSimulationController(game, undefined, account),
    stockId: stock.id,
    pricePaise,
  }
}

function addPair(
  controller: ReturnType<typeof createSimulationController>,
  stockId: string | number,
  stopLossPricePaise: number,
  takeProfitPricePaise: number,
) {
  return addControllerOcoPair(
    controller,
    createStopLossRule(
      'controller-oco-sl',
      stockId,
      2,
      stopLossPricePaise,
      controller.game.tick,
    ),
    createTakeProfitRule(
      'controller-oco-tp',
      stockId,
      2,
      takeProfitPricePaise,
      controller.game.tick,
    ),
    'controller-oco-group',
  )
}

describe('controller OCO integration', () => {
  it('adds an OCO pair through the controller with one shared share reservation', () => {
    const { controller, stockId, pricePaise } = makeController('controller-oco-add')
    const next = addPair(
      controller,
      stockId,
      pricePaise * 2,
      Math.max(1, Math.floor(pricePaise / 2)),
    )

    expect(next.tradingAccount.automationRules).toHaveLength(2)
    expect(next.tradingAccount.automationRules.map((rule) => rule.ocoGroupId))
      .toEqual(['controller-oco-group', 'controller-oco-group'])
    expect(next.tradingAccount.reservedSharesByOcoGroup)
      .toEqual({ 'controller-oco-group': 2 })
    expect(next.tradingAccount.reservedSharesByAutomationRule).toEqual({})
    expect(controller.tradingAccount.automationRules).toEqual([])
  })

  it('rejects an OCO pair when either stock is absent from the game', () => {
    const { controller, stockId, pricePaise } = makeController('controller-oco-unknown')
    const stopLoss = createStopLossRule(
      'unknown-oco-sl', 'NOT-A-STOCK', 1, pricePaise * 2, controller.game.tick,
    )
    const takeProfit = createTakeProfitRule(
      'unknown-oco-tp', stockId, 1, Math.max(1, Math.floor(pricePaise / 2)), controller.game.tick,
    )

    expect(() => addControllerOcoPair(
      controller, stopLoss, takeProfit, 'unknown-oco-group',
    )).toThrow('Stock not found')
  })

  it('cancelling either OCO leg cancels both and releases the shared reservation', () => {
    const { controller, stockId, pricePaise } = makeController('controller-oco-cancel')
    const added = addPair(
      controller, stockId,
      pricePaise * 2,
      Math.max(1, Math.floor(pricePaise / 2)),
    )
    const cancelled = cancelControllerAutomationRule(added, 'controller-oco-tp')

    expect(cancelled.tradingAccount.automationRules.map((rule) => rule.status))
      .toEqual(['cancelled', 'cancelled'])
    expect(cancelled.tradingAccount.reservedSharesByOcoGroup).toEqual({})
  })

  it('executes the stop-loss and cancels the take-profit sibling during an open minute', () => {
    const { controller, stockId, pricePaise } = makeController('controller-oco-sl-run')
    const added = addPair(
      controller, stockId,
      pricePaise * 2,
      pricePaise * 2,
    )
    const next = advanceControllerByMinutes(added, 1)

    expect(next.tradingAccount.automationRules.find((rule) => rule.id === 'controller-oco-sl')?.status)
      .toBe('triggered')
    expect(next.tradingAccount.automationRules.find((rule) => rule.id === 'controller-oco-tp')?.status)
      .toBe('cancelled')
    expect(next.tradingAccount.orders.find((order) => order.id === 'automation:controller-oco-sl')?.status)
      .toBe('filled')
    expect(next.tradingAccount.ledger).toHaveLength(1)
    expect(next.tradingAccount.ledger[0]).toMatchObject({ side: 'sell', quantity: 2 })
    expect(next.tradingAccount.portfolio.holdings[String(stockId)].quantity).toBe(3)
    expect(next.tradingAccount.reservedSharesByOcoGroup).toEqual({})
  })

  it('executes the take-profit and cancels the stop-loss sibling during an open minute', () => {
    const { controller, stockId, pricePaise } = makeController('controller-oco-tp-run')
    const added = addPair(
      controller, stockId,
      Math.max(1, Math.floor(pricePaise / 2)),
      Math.max(1, Math.floor(pricePaise / 2)),
    )
    const next = advanceControllerByMinutes(added, 1)

    expect(next.tradingAccount.automationRules.find((rule) => rule.id === 'controller-oco-tp')?.status)
      .toBe('triggered')
    expect(next.tradingAccount.automationRules.find((rule) => rule.id === 'controller-oco-sl')?.status)
      .toBe('cancelled')
    expect(next.tradingAccount.orders.find((order) => order.id === 'automation:controller-oco-tp')?.status)
      .toBe('filled')
    expect(next.tradingAccount.ledger).toHaveLength(1)
    expect(next.tradingAccount.ledger[0]).toMatchObject({ side: 'sell', quantity: 2 })
    expect(next.tradingAccount.portfolio.holdings[String(stockId)].quantity).toBe(3)
    expect(next.tradingAccount.reservedSharesByOcoGroup).toEqual({})
  })

  it('does not evaluate OCO rules while the market is closed', () => {
    const { controller, stockId, pricePaise } = makeController(
      'controller-oco-closed', makeTick(2026, 1, 5, 8, 0),
    )
    const added = addPair(
      controller, stockId,
      pricePaise * 2,
      Math.max(1, Math.floor(pricePaise / 2)),
    )
    const next = advanceControllerByMinutes(added, 1)

    expect(next.tradingAccount.automationRules.map((rule) => rule.status))
      .toEqual(['active', 'active'])
    expect(next.tradingAccount.orders).toHaveLength(0)
    expect(next.tradingAccount.ledger).toHaveLength(0)
    expect(next.tradingAccount.reservedSharesByOcoGroup)
      .toEqual({ 'controller-oco-group': 2 })
  })
})
