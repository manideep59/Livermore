import { describe, expect, it } from 'vitest'

import { makeTick } from '../src/engine/clock'
import { createInitialGameState } from '../src/engine/state'
import {
  advanceControllerByMinutes,
  addControllerAutomationRule,
  cancelControllerAutomationRule,
  createSimulationController,
} from '../src/engine/controller'
import {
  createTradingAccount,
} from '../src/engine/trading/execution'
import {
  createWallet,
} from '../src/engine/trading/wallet'
import {
  applyTradeFill,
  createPortfolio,
} from '../src/engine/trading/portfolio'
import {
  createStopLossRule,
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

  const account = createTradingAccount(
    createWallet('beginner'),
    portfolio,
  )

  return {
    controller: createSimulationController(game, undefined, account),
    stockId: stock.id,
    pricePaise,
  }
}

describe('controller automation integration', () => {
  it('adds an automation rule through the controller and reserves its shares', () => {
    const { controller, stockId, pricePaise } = makeController(
      'controller-automation-add',
    )
    const rule = createStopLossRule(
      'controller-sl-1',
      stockId,
      2,
      pricePaise * 2,
      controller.game.tick,
    )

    const next = addControllerAutomationRule(controller, rule)

    expect(next.tradingAccount.automationRules).toHaveLength(1)
    expect(next.tradingAccount.automationRules[0].id)
      .toBe('controller-sl-1')
    expect(next.tradingAccount.reservedSharesByAutomationRule)
      .toEqual({ 'controller-sl-1': 2 })
    expect(controller.tradingAccount.automationRules).toEqual([])
  })

  it('rejects an automation rule for a stock absent from the game', () => {
    const { controller } = makeController('controller-automation-unknown')
    const rule = createStopLossRule(
      'unknown-stock-rule',
      'NOT-A-STOCK',
      1,
      1_000,
      controller.game.tick,
    )

    expect(() => addControllerAutomationRule(controller, rule))
      .toThrow('Stock not found')
  })

  it('cancels a controller automation rule and releases reserved shares', () => {
    const { controller, stockId, pricePaise } = makeController(
      'controller-automation-cancel',
    )
    const added = addControllerAutomationRule(
      controller,
      createStopLossRule(
        'controller-sl-cancel',
        stockId,
        3,
        pricePaise * 2,
        controller.game.tick,
      ),
    )

    const cancelled = cancelControllerAutomationRule(
      added,
      'controller-sl-cancel',
    )

    expect(cancelled.tradingAccount.automationRules[0].status)
      .toBe('cancelled')
    expect(cancelled.tradingAccount.reservedSharesByAutomationRule)
      .toEqual({})
  })

  it('triggers and executes a stop-loss sell during an open market minute', () => {
    const { controller, stockId, pricePaise } = makeController(
      'controller-automation-execute',
    )
    const added = addControllerAutomationRule(
      controller,
      createStopLossRule(
        'controller-sl-execute',
        stockId,
        2,
        pricePaise * 2,
        controller.game.tick,
      ),
    )

    const next = advanceControllerByMinutes(added, 1)
    const rule = next.tradingAccount.automationRules[0]
    const order = next.tradingAccount.orders.find(
      (item) => item.id === 'automation:controller-sl-execute',
    )

    expect(rule.status).toBe('triggered')
    expect(order?.status).toBe('filled')
    expect(next.tradingAccount.ledger).toHaveLength(1)
    expect(next.tradingAccount.ledger[0]).toMatchObject({
      orderId: 'automation:controller-sl-execute',
      side: 'sell',
      quantity: 2,
    })
    expect(next.tradingAccount.portfolio.holdings[String(stockId)].quantity)
      .toBe(3)
    expect(next.tradingAccount.reservedSharesByAutomationRule).toEqual({})
    expect(next.tradingAccount.reservedSharesByOrder).toEqual({})
  })

  it('does not trigger or execute automation while the market is closed', () => {
    const { controller, stockId, pricePaise } = makeController(
      'controller-automation-closed',
      makeTick(2026, 1, 5, 8, 0),
    )
    const added = addControllerAutomationRule(
      controller,
      createStopLossRule(
        'controller-sl-closed',
        stockId,
        2,
        pricePaise * 2,
        controller.game.tick,
      ),
    )

    const next = advanceControllerByMinutes(added, 1)

    expect(next.tradingAccount.automationRules[0].status).toBe('active')
    expect(next.tradingAccount.orders).toHaveLength(0)
    expect(next.tradingAccount.ledger).toHaveLength(0)
    expect(next.tradingAccount.reservedSharesByAutomationRule)
      .toEqual({ 'controller-sl-closed': 2 })
  })

  it('does not execute an automation rule more than once', () => {
    const { controller, stockId, pricePaise } = makeController(
      'controller-automation-once',
    )
    const added = addControllerAutomationRule(
      controller,
      createStopLossRule(
        'controller-sl-once',
        stockId,
        2,
        pricePaise * 2,
        controller.game.tick,
      ),
    )

    const first = advanceControllerByMinutes(added, 1)
    const second = advanceControllerByMinutes(first, 1)

    expect(first.tradingAccount.ledger).toHaveLength(1)
    expect(second.tradingAccount.ledger).toHaveLength(1)
    expect(second.tradingAccount.orders).toHaveLength(1)
    expect(second.tradingAccount.portfolio.holdings[String(stockId)].quantity)
      .toBe(3)
  })
})
