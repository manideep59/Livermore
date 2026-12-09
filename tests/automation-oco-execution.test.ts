import { describe, expect, it } from 'vitest'
import { createWallet } from '../src/engine/trading/wallet'
import { createPortfolio, applyTradeFill } from '../src/engine/trading/portfolio'
import {
  addTradingAutomationRule,
  addTradingOcoPair,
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

function makePair(quantity = 6) {
  const account = makeAccount()
  const stopLoss = createStopLossRule(
    'sl-abc',
    'ABC',
    quantity,
    9_000,
    10,
  )
  const takeProfit = createTakeProfitRule(
    'tp-abc',
    'ABC',
    quantity,
    12_000,
    10,
  )

  return addTradingOcoPair(account, stopLoss, takeProfit, 'oco-abc')
}

describe('OCO trading-account integration', () => {
  it('adds both rules but reserves the shares only once', () => {
    const account = makePair()

    expect(account.automationRules).toHaveLength(2)
    expect(account.automationRules.every((rule) => rule.ocoGroupId === 'oco-abc'))
      .toBe(true)
    expect(account.reservedSharesByOcoGroup).toEqual({ 'oco-abc': 6 })
    expect(account.reservedSharesByAutomationRule).toEqual({})
  })

  it('prevents an OCO pair from reserving shares already committed elsewhere', () => {
    const account = makeAccount(10)
    const manualSell = placeTradingOrder(
      account,
      { stockId: 'ABC', side: 'sell', type: 'market', quantity: 5 },
      { stockId: 'ABC', pricePaise: 10_000 },
      10,
      'manual-sell',
    )

    expect(() =>
      addTradingOcoPair(
        manualSell,
        createStopLossRule('sl-abc', 'ABC', 6, 9_000, 10),
        createTakeProfitRule('tp-abc', 'ABC', 6, 12_000, 10),
        'oco-abc',
      ),
    ).toThrow('Insufficient available shares for OCO pair')
  })

  it('counts an OCO reservation once when placing another sell order', () => {
    const account = makePair(6)

    expect(() =>
      placeTradingOrder(
        account,
        { stockId: 'ABC', side: 'sell', type: 'market', quantity: 5 },
        { stockId: 'ABC', pricePaise: 10_000 },
        10,
        'extra-sell',
      ),
    ).toThrow('Insufficient available shares')
  })

  it('cancelling either OCO leg cancels both and releases the shared reservation', () => {
    const account = makePair(6)
    const cancelled = cancelTradingAutomationRule(account, 'tp-abc')

    expect(cancelled.automationRules.every((rule) => rule.status === 'cancelled'))
      .toBe(true)
    expect(cancelled.reservedSharesByOcoGroup).toEqual({})
    expect(cancelled.reservedSharesByAutomationRule).toEqual({})
  })

  it('moves the shared reservation to one sell order when stop-loss triggers', () => {
    const account = makePair(6)
    const result = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 8_900, tick: 11 },
    ])

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].ruleId).toBe('sl-abc')
    expect(result.account.reservedSharesByOcoGroup).toEqual({})
    expect(result.account.reservedSharesByOrder['automation:sl-abc']).toBe(6)
    expect(result.account.automationRules.find((rule) => rule.id === 'tp-abc')?.status)
      .toBe('cancelled')
    expect(result.account.orders).toHaveLength(1)
  })

  it('moves the shared reservation to one sell order when take-profit triggers', () => {
    const account = makePair(6)
    const result = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 12_100, tick: 11 },
    ])

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].ruleId).toBe('tp-abc')
    expect(result.account.reservedSharesByOcoGroup).toEqual({})
    expect(result.account.reservedSharesByOrder['automation:tp-abc']).toBe(6)
    expect(result.account.automationRules.find((rule) => rule.id === 'sl-abc')?.status)
      .toBe('cancelled')
    expect(result.account.orders).toHaveLength(1)
  })

  it('executes the OCO winner and updates holdings exactly once', () => {
    const account = makePair(6)
    const triggered = processTradingAutomations(account, [
      { stockId: 'ABC', pricePaise: 8_900, tick: 11 },
    ]).account

    const executed = processTradingOrders(
      triggered,
      [{ stockId: 'ABC', pricePaise: 8_900 }],
      11,
    )

    expect(executed.fills).toHaveLength(1)
    expect(executed.account.portfolio.holdings.ABC.quantity).toBe(4)
    expect(executed.account.orders[0].status).toBe('filled')
    expect(executed.account.reservedSharesByOrder).toEqual({})
    expect(executed.account.reservedSharesByOcoGroup).toEqual({})
  })

  it('preserves the original account when adding and triggering an OCO pair', () => {
    const original = makeAccount()
    const paired = makePair(6)
    const triggered = processTradingAutomations(paired, [
      { stockId: 'ABC', pricePaise: 8_900, tick: 11 },
    ]).account

    expect(original.automationRules).toEqual([])
    expect(original.reservedSharesByOcoGroup).toEqual({})
    expect(paired.automationRules.every((rule) => rule.status === 'active')).toBe(true)
    expect(paired.reservedSharesByOcoGroup).toEqual({ 'oco-abc': 6 })
    expect(triggered.reservedSharesByOcoGroup).toEqual({})
  })

  it('rejects adding an OCO pair with duplicate rule IDs', () => {
    const account = makePair(4)

    expect(() =>
      addTradingOcoPair(
        account,
        createStopLossRule('sl-abc', 'ABC', 2, 8_000, 20),
        createTakeProfitRule('tp-new', 'ABC', 2, 13_000, 20),
        'oco-new',
      ),
    ).toThrow('Automation rule ID already exists: sl-abc')
  })

  it('still supports ordinary non-OCO automation reservations', () => {
    const account = addTradingAutomationRule(
      makeAccount(),
      createStopLossRule('sl-normal', 'ABC', 3, 9_000, 10),
    )

    expect(account.reservedSharesByAutomationRule).toEqual({
      'sl-normal': 3,
    })
    expect(account.reservedSharesByOcoGroup).toEqual({})
  })
})
