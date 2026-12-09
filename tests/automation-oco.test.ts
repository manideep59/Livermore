import { describe, expect, it } from 'vitest'
import {
  addAutomationRule,
  cancelAutomationRule,
  createStopLossRule,
  createTakeProfitRule,
  pairStopLossAndTakeProfit,
  processAutomationRules,
} from '../src/engine/trading/automation'

function makeOcoRules() {
  const stopLoss = createStopLossRule(
    'sl-abc',
    'ABC',
    10,
    9_000,
    100,
  )
  const takeProfit = createTakeProfitRule(
    'tp-abc',
    'ABC',
    10,
    12_000,
    100,
  )

  const added = addAutomationRule(
    addAutomationRule([], stopLoss),
    takeProfit,
  )

  return {
    stopLoss,
    takeProfit,
    rules: pairStopLossAndTakeProfit(
      added,
      'sl-abc',
      'tp-abc',
      'oco-abc',
    ),
  }
}

describe('OCO automation rule model', () => {
  it('pairs one stop-loss and one take-profit for the same stock and quantity', () => {
    const { rules } = makeOcoRules()

    expect(rules).toHaveLength(2)
    expect(rules.map((rule) => rule.ocoGroupId)).toEqual([
      'oco-abc',
      'oco-abc',
    ])
  })

  it('does not mutate the original rules when creating a pair', () => {
    const stopLoss = createStopLossRule('sl-1', 'ABC', 5, 9_000, 10)
    const takeProfit = createTakeProfitRule('tp-1', 'ABC', 5, 12_000, 10)
    const original = [stopLoss, takeProfit]

    const paired = pairStopLossAndTakeProfit(
      original,
      'sl-1',
      'tp-1',
      'oco-1',
    )

    expect(original.every((rule) => rule.ocoGroupId === undefined)).toBe(true)
    expect(paired.every((rule) => rule.ocoGroupId === 'oco-1')).toBe(true)
  })

  it('rejects rules for different stocks', () => {
    const rules = [
      createStopLossRule('sl-1', 'ABC', 5, 9_000, 10),
      createTakeProfitRule('tp-1', 'XYZ', 5, 12_000, 10),
    ]

    expect(() =>
      pairStopLossAndTakeProfit(rules, 'sl-1', 'tp-1', 'oco-1'),
    ).toThrow('OCO rules must reference the same stock')
  })

  it('rejects rules with different quantities', () => {
    const rules = [
      createStopLossRule('sl-1', 'ABC', 5, 9_000, 10),
      createTakeProfitRule('tp-1', 'ABC', 4, 12_000, 10),
    ]

    expect(() =>
      pairStopLossAndTakeProfit(rules, 'sl-1', 'tp-1', 'oco-1'),
    ).toThrow('OCO rules must have the same quantity')
  })

  it('rejects a pair if either rule is not the expected type', () => {
    const rules = [
      createTakeProfitRule('first', 'ABC', 5, 9_000, 10),
      createStopLossRule('second', 'ABC', 5, 12_000, 10),
    ]

    expect(() =>
      pairStopLossAndTakeProfit(rules, 'first', 'second', 'oco-1'),
    ).toThrow('First OCO rule must be a stop-loss')
  })

  it('rejects rules that are already paired', () => {
    const { rules } = makeOcoRules()

    expect(() =>
      pairStopLossAndTakeProfit(rules, 'sl-abc', 'tp-abc', 'oco-2'),
    ).toThrow('An automation rule can belong to only one OCO pair')
  })

  it('cancels the take-profit leg when the stop-loss triggers', () => {
    const { rules } = makeOcoRules()
    const result = processAutomationRules(rules, [
      { stockId: 'ABC', pricePaise: 8_900, tick: 101 },
    ])

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].ruleId).toBe('sl-abc')
    expect(result.rules.find((rule) => rule.id === 'sl-abc')?.status)
      .toBe('triggered')
    expect(result.rules.find((rule) => rule.id === 'tp-abc')?.status)
      .toBe('cancelled')
  })

  it('cancels the stop-loss leg when the take-profit triggers', () => {
    const { rules } = makeOcoRules()
    const result = processAutomationRules(rules, [
      { stockId: 'ABC', pricePaise: 12_100, tick: 101 },
    ])

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].ruleId).toBe('tp-abc')
    expect(result.rules.find((rule) => rule.id === 'tp-abc')?.status)
      .toBe('triggered')
    expect(result.rules.find((rule) => rule.id === 'sl-abc')?.status)
      .toBe('cancelled')
  })

  it('cancels both legs when either member is manually cancelled', () => {
    const { rules } = makeOcoRules()
    const result = cancelAutomationRule(rules, 'sl-abc')

    expect(result.every((rule) => rule.status === 'cancelled')).toBe(true)
  })

  it('does not trigger either leg when neither threshold is reached', () => {
    const { rules } = makeOcoRules()
    const result = processAutomationRules(rules, [
      { stockId: 'ABC', pricePaise: 10_000, tick: 101 },
    ])

    expect(result.triggers).toHaveLength(0)
    expect(result.rules.every((rule) => rule.status === 'active')).toBe(true)
  })

  it('produces at most one trigger even if both thresholds overlap', () => {
    const stopLoss = createStopLossRule('sl-1', 'ABC', 5, 12_000, 10)
    const takeProfit = createTakeProfitRule('tp-1', 'ABC', 5, 9_000, 10)
    const paired = pairStopLossAndTakeProfit(
      [stopLoss, takeProfit],
      'sl-1',
      'tp-1',
      'oco-1',
    )

    const result = processAutomationRules(paired, [
      { stockId: 'ABC', pricePaise: 10_000, tick: 11 },
    ])

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].ruleId).toBe('sl-1')
    expect(result.rules.find((rule) => rule.id === 'tp-1')?.status)
      .toBe('cancelled')
  })
})
