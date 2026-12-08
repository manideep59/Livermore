import { describe, expect, it } from 'vitest'
import { createWallet } from '../src/engine/trading/wallet'
import { createPortfolio, applyTradeFill } from '../src/engine/trading/portfolio'
import {
  addTradingAutomationRule,
  cancelTradingAutomationRule,
  createTradingAccount,
  placeTradingOrder,
  processTradingAutomations,
  processTradingOrders,
} from '../src/engine/trading/execution'
import {
  createStopLossRule,
  createTakeProfitRule,
} from '../src/engine/trading/automation'

function makeAccount(quantity = 10) {
  const portfolio = applyTradeFill(createPortfolio(), {
    orderId: 'seed-buy',
    stockId: 'ABC',
    side: 'buy',
    quantity,
    pricePaise: 10_000,
    notionalPaise: quantity * 10_000,
    executedAt: 1,
  })
  return createTradingAccount(createWallet('beginner'), portfolio)
}

describe('automated trading execution', () => {
  it('reserves shares when an automation rule is added', () => {
    const account = makeAccount()
    const rule = createStopLossRule('sl-1', 'ABC', 4, 9_000, 10)
    const next = addTradingAutomationRule(account, rule)

    expect(next.reservedSharesByAutomationRule['sl-1']).toBe(4)
    expect(next.automationRules).toHaveLength(1)
    expect(account.reservedSharesByAutomationRule).toEqual({})
  })

  it('prevents automation rules from reserving more shares than available', () => {
    const account = makeAccount(5)
    const first = addTradingAutomationRule(
      account,
      createStopLossRule('sl-1', 'ABC', 3, 9_000, 10),
    )

    expect(() =>
      addTradingAutomationRule(
        first,
        createTakeProfitRule('tp-1', 'ABC', 3, 11_000, 10),
      ),
    ).toThrow('Insufficient available shares for automation rule')
  })

  it('counts pending manual sell orders when reserving automation shares', () => {
    const account = makeAccount(5)
    const withSell = placeTradingOrder(
      account,
      { stockId: 'ABC', side: 'sell', type: 'market', quantity: 3 },
      { stockId: 'ABC', pricePaise: 10_000 },
      10,
      'manual-sell',
    )

    expect(() =>
      addTradingAutomationRule(
        withSell,
        createStopLossRule('sl-1', 'ABC', 3, 9_000, 10),
      ),
    ).toThrow('Insufficient available shares for automation rule')
  })

  it('releases reserved shares when an automation rule is cancelled', () => {
    const account = addTradingAutomationRule(
      makeAccount(),
      createStopLossRule('sl-1', 'ABC', 4, 9_000, 10),
    )
    const next = cancelTradingAutomationRule(account, 'sl-1')

    expect(next.reservedSharesByAutomationRule).toEqual({})
    expect(next.automationRules[0].status).toBe('cancelled')
  })

  it('transfers a triggered rule reservation to a market sell order', () => {
    const account = addTradingAutomationRule(
      makeAccount(),
      createStopLossRule('sl-1', 'ABC', 4, 9_000, 10),
    )
    const result = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 8_900, tick: 11 },
    ])

    expect(result.triggers).toHaveLength(1)
    expect(result.account.reservedSharesByAutomationRule).toEqual({})
    expect(result.account.reservedSharesByOrder['automation:sl-1']).toBe(4)
    expect(result.account.orders[0]).toMatchObject({
      id: 'automation:sl-1',
      side: 'sell',
      type: 'market',
      quantity: 4,
      status: 'pending',
      createdAt: 11,
    })
  })

  it('executes the triggered market sell at the triggering quote', () => {
    const account = addTradingAutomationRule(
      makeAccount(),
      createStopLossRule('sl-1', 'ABC', 4, 9_000, 10),
    )
    const triggered = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 8_900, tick: 11 },
    ]).account
    const executed = processTradingOrders(
      triggered,
      [{ stockId: 'ABC', pricePaise: 8_900 }],
      11,
    )

    expect(executed.fills).toHaveLength(1)
    expect(executed.fills[0]).toMatchObject({
      orderId: 'automation:sl-1',
      side: 'sell',
      quantity: 4,
      pricePaise: 8_900,
    })
    expect(executed.account.portfolio.holdings.ABC.quantity).toBe(6)
    expect(executed.account.orders[0].status).toBe('filled')
    expect(executed.account.reservedSharesByOrder).toEqual({})
  })

  it('does not trigger before the rule creation tick', () => {
    const account = addTradingAutomationRule(
      makeAccount(),
      createStopLossRule('sl-1', 'ABC', 2, 9_000, 20),
    )
    const result = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 8_000, tick: 19 },
    ])

    expect(result.triggers).toHaveLength(0)
    expect(result.account.reservedSharesByAutomationRule['sl-1']).toBe(2)
  })

  it('does not execute the same automation twice', () => {
    const account = addTradingAutomationRule(
      makeAccount(),
      createStopLossRule('sl-1', 'ABC', 2, 9_000, 10),
    )
    const first = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 8_000, tick: 11 },
    ])
    const second = processTradingAutomations(first.account, [
      { stockId: 'ABC', pricePaise: 7_000, tick: 12 },
    ])

    expect(first.triggers).toHaveLength(1)
    expect(second.triggers).toHaveLength(0)
    expect(second.account.orders).toHaveLength(1)
  })

  it('does not mutate the original account when a rule is processed', () => {
    const account = addTradingAutomationRule(
      makeAccount(),
      createStopLossRule('sl-1', 'ABC', 2, 9_000, 10),
    )
    const result = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 8_000, tick: 11 },
    ])

    expect(account.automationRules[0].status).toBe('active')
    expect(account.reservedSharesByAutomationRule['sl-1']).toBe(2)
    expect(result.account.automationRules[0].status).toBe('triggered')
  })
})
