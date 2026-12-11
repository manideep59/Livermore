
import { describe, expect, it } from 'vitest'

import {
  addAutomationRule,
  cancelAutomationRule,
  createStopLossRule,
  createTakeProfitRule,
  createTrailingStopRule,
  processAutomationRules,
} from '../src/engine/trading/automation'

describe('automation engine', () => {
  it('creates a stop-loss rule', () => {
    const rule = createStopLossRule(
      'sl-1', 1, 10, 9_000, 100,
    )

    expect(rule.type).toBe('stop-loss')
    expect(rule.status).toBe('active')
    expect(rule.triggerPricePaise).toBe(9_000)
  })

  it('creates a take-profit rule', () => {
    const rule = createTakeProfitRule(
      'tp-1', 1, 10, 12_000, 100,
    )

    expect(rule.type).toBe('take-profit')
    expect(rule.status).toBe('active')
    expect(rule.targetPricePaise).toBe(12_000)
  })

  it('creates a trailing stop with the correct initial stop price', () => {
    const rule = createTrailingStopRule(
      'ts-1', 1, 10, 10_000, 1_000, 100,
    )

    expect(rule.highestPricePaise).toBe(10_000)
    expect(rule.stopPricePaise).toBe(9_000)
  })

  it('triggers a stop-loss when the market falls to its threshold', () => {
    const rule = createStopLossRule(
      'sl-2', 1, 5, 9_000, 100,
    )

    const result = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 9_000, tick: 101 }],
    )

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].ruleId).toBe('sl-2')
    expect(result.triggers[0].triggeredPricePaise).toBe(9_000)
    expect(result.rules[0].status).toBe('triggered')
  })

  it('triggers a stop-loss when price falls below its threshold', () => {
    const rule = createStopLossRule(
      'sl-3', 1, 5, 9_000, 100,
    )

    const result = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 8_500, tick: 101 }],
    )

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].triggeredPricePaise).toBe(8_500)
  })

  it('does not trigger a stop-loss while price is above its threshold', () => {
    const rule = createStopLossRule(
      'sl-4', 1, 5, 9_000, 100,
    )

    const result = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 9_500, tick: 101 }],
    )

    expect(result.triggers).toHaveLength(0)
    expect(result.rules[0].status).toBe('active')
  })

  it('triggers a take-profit when price reaches its target', () => {
    const rule = createTakeProfitRule(
      'tp-2', 1, 5, 12_000, 100,
    )

    const result = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 12_000, tick: 101 }],
    )

    expect(result.triggers).toHaveLength(1)
    expect(result.triggers[0].ruleType).toBe('take-profit')
    expect(result.rules[0].status).toBe('triggered')
  })

  it('does not trigger a take-profit below its target', () => {
    const rule = createTakeProfitRule(
      'tp-3', 1, 5, 12_000, 100,
    )

    const result = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 11_500, tick: 101 }],
    )

    expect(result.triggers).toHaveLength(0)
  })

  it('raises a trailing stop when the market reaches a new high', () => {
    const rule = createTrailingStopRule(
      'ts-2', 1, 5, 10_000, 1_000, 100,
    )

    const result = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 12_000, tick: 101 }],
    )

    const updated = result.rules[0]

    expect(updated.type).toBe('trailing-stop')

    if (updated.type !== 'trailing-stop') {
      throw new Error('Expected trailing-stop rule')
    }

    expect(updated.highestPricePaise).toBe(12_000)
    expect(updated.stopPricePaise).toBe(10_800)
    expect(updated.status).toBe('active')
    expect(result.triggers).toHaveLength(0)
  })

  it('triggers a trailing stop after a rise followed by a fall', () => {
    const initial = createTrailingStopRule(
      'ts-3', 1, 5, 10_000, 1_000, 100,
    )

    const afterRise = processAutomationRules(
      [initial],
      [{ stockId: 1, pricePaise: 12_000, tick: 101 }],
    )

    const afterFall = processAutomationRules(
      afterRise.rules,
      [{ stockId: 1, pricePaise: 10_800, tick: 102 }],
    )

    expect(afterFall.triggers).toHaveLength(1)
    expect(afterFall.triggers[0].ruleType).toBe('trailing-stop')
    expect(afterFall.rules[0].status).toBe('triggered')
  })

  it('never lowers a trailing stop when the price falls', () => {
    const initial = createTrailingStopRule(
      'ts-4', 1, 5, 10_000, 1_000, 100,
    )

    const afterRise = processAutomationRules(
      [initial],
      [{ stockId: 1, pricePaise: 12_000, tick: 101 }],
    )

    const afterSmallFall = processAutomationRules(
      afterRise.rules,
      [{ stockId: 1, pricePaise: 11_500, tick: 102 }],
    )

    const updated = afterSmallFall.rules[0]

    if (updated.type !== 'trailing-stop') {
      throw new Error('Expected trailing-stop rule')
    }

    expect(updated.highestPricePaise).toBe(12_000)
    expect(updated.stopPricePaise).toBe(10_800)
    expect(updated.status).toBe('active')
  })

  it('ignores snapshots from before rule creation', () => {
    const rule = createStopLossRule(
      'sl-5', 1, 5, 9_000, 200,
    )

    const result = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 8_000, tick: 199 }],
    )

    expect(result.triggers).toHaveLength(0)
    expect(result.rules[0].status).toBe('active')
  })

  it('does nothing when a quote is missing', () => {
    const rule = createStopLossRule(
      'sl-6', 1, 5, 9_000, 100,
    )

    const result = processAutomationRules([rule], [])

    expect(result.triggers).toHaveLength(0)
    expect(result.rules[0]).toEqual(rule)
  })

  it('does not trigger an already-triggered rule again', () => {
    const rule = createStopLossRule(
      'sl-7', 1, 5, 9_000, 100,
    )

    const first = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 8_000, tick: 101 }],
    )

    const second = processAutomationRules(
      first.rules,
      [{ stockId: 1, pricePaise: 7_000, tick: 102 }],
    )

    expect(first.triggers).toHaveLength(1)
    expect(second.triggers).toHaveLength(0)
  })

  it('adds a rule to the automation book', () => {
    const rule = createStopLossRule(
      'sl-8', 1, 5, 9_000, 100,
    )

    const rules = addAutomationRule([], rule)

    expect(rules).toHaveLength(1)
    expect(rules[0]).toEqual(rule)
  })

  it('rejects duplicate rule IDs', () => {
    const rule = createStopLossRule(
      'sl-9', 1, 5, 9_000, 100,
    )

    expect(() => addAutomationRule([rule], rule))
      .toThrow('Automation rule ID already exists')
  })

  it('cancels an active automation rule', () => {
    const rule = createStopLossRule(
      'sl-10', 1, 5, 9_000, 100,
    )

    const cancelled = cancelAutomationRule([rule], 'sl-10')

    expect(cancelled[0].status).toBe('cancelled')
  })

  it('rejects cancellation of an unknown rule', () => {
    expect(() => cancelAutomationRule([], 'missing'))
      .toThrow('Automation rule not found')
  })

  it('rejects cancellation of an already-triggered rule', () => {
    const rule = createStopLossRule(
      'sl-11', 1, 5, 9_000, 100,
    )

    const triggered = processAutomationRules(
      [rule],
      [{ stockId: 1, pricePaise: 8_000, tick: 101 }],
    )

    expect(() =>
      cancelAutomationRule(triggered.rules, 'sl-11'),
    ).toThrow('Only active automation rules can be cancelled')
  })

  it('rejects invalid quantities and prices', () => {
    expect(() =>
      createStopLossRule('bad-1', 1, 0, 9_000, 100),
    ).toThrow(RangeError)

    expect(() =>
      createTakeProfitRule('bad-2', 1, 1, 0, 100),
    ).toThrow(RangeError)
  })

  it('rejects invalid trailing percentages', () => {
    expect(() =>
      createTrailingStopRule(
        'bad-3', 1, 1, 10_000, 10_000, 100,
      ),
    ).toThrow(RangeError)

    expect(() =>
      createTrailingStopRule(
        'bad-4', 1, 1, 10_000, 0, 100,
      ),
    ).toThrow(RangeError)
  })


  it('rejects malformed restored rules before adding or processing them', () => {
    const valid = createStopLossRule('sl-valid', 1, 5, 9_000, 100)
    const malformed = { ...valid, quantity: 0 }

    expect(() => addAutomationRule([], malformed)).toThrow(/Quantity/)
    expect(() => processAutomationRules([malformed], [])).toThrow(/Quantity/)
  })

  it('rejects duplicate rule IDs in a restored automation book', () => {
    const rule = createStopLossRule('sl-duplicate', 1, 5, 9_000, 100)

    expect(() => processAutomationRules([rule, rule], [])).toThrow(/already exists/)
  })

  it('rejects duplicate or invalid market snapshots instead of silently choosing one', () => {
    const rule = createStopLossRule('sl-snapshot', 1, 5, 9_000, 100)

    expect(() => processAutomationRules([rule], [
      { stockId: 1, pricePaise: 8_000, tick: 101 },
      { stockId: 1, pricePaise: 9_000, tick: 101 },
    ])).toThrow(/Duplicate market snapshot/)

    expect(() => processAutomationRules([rule], [
      { stockId: 1, pricePaise: 0, tick: 101 },
    ])).toThrow(/Market price/)
  })

  it('rejects an OCO book with a missing paired rule', () => {
    const stopLoss = createStopLossRule('sl-orphan', 1, 5, 9_000, 100)
    const takeProfit = createTakeProfitRule('tp-orphan', 1, 5, 12_000, 100)
    const paired = [
      { ...stopLoss, ocoGroupId: 'oco-orphan' },
      { ...takeProfit, ocoGroupId: 'oco-orphan' },
    ]

    expect(() => processAutomationRules([paired[0]], [])).toThrow(/exactly two rules/)
  })

  it('does not mutate the original rule book', () => {
    const rule = createStopLossRule(
      'sl-12', 1, 5, 9_000, 100,
    )

    const original = [rule]

    const result = processAutomationRules(
      original,
      [{ stockId: 1, pricePaise: 8_000, tick: 101 }],
    )

    expect(original[0].status).toBe('active')
    expect(result.rules[0].status).toBe('triggered')
  })
})
