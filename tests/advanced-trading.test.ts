import { describe, expect, it } from 'vitest'
import { makeTick } from '../src/engine/clock'
import { createInitialGameState } from '../src/engine/state'
import { addControllerStrategy, advanceControllerByMinutes, configureAdvancedTrading, createSimulationController, setControllerStrategyEnabled, placeControllerOrder } from '../src/engine/controller'
import { createBracketProtection, createConditionalEntryRule, createScheduledExitRule, evaluateAdvancedAutomation } from '../src/engine/trading/advancedAutomation'
import { calculateTransactionCharges, DEFAULT_TRANSACTION_CHARGE_CONFIG } from '../src/engine/trading/charges'
import { appendEquitySnapshot, calculateMaximumDrawdownBps, createEquitySnapshot } from '../src/engine/trading/equitySnapshots'
import { evaluateRiskControls, DEFAULT_RISK_CONTROL_CONFIG } from '../src/engine/trading/riskControls'
import { evaluateStrategy, type StrategyDefinition } from '../src/engine/trading/strategy'
import { appendStrategyMonitorEvent, summarizeStrategyMonitor } from '../src/engine/trading/strategyMonitoring'
import { generateOptionDepth, executeOptionDepth } from '../src/engine/options/depth'
import { createOptionStrategyPlan, recordOptionStrategyLegFill, markOptionStrategyLegTerminal } from '../src/engine/trading/optionsStrategyAutomation'
import type { OptionContract } from '../src/engine/options/contracts'

const tick = makeTick(2026, 1, 5, 10, 0)

describe('Step 10.10 advanced trading domain modules', () => {
  it('creates a paired bracket protection using existing OCO rules', () => {
    const bracket = createBracketProtection({ id: 'br-1', stockId: 1, quantity: 5, stopLossPaise: 9_000, targetPaise: 11_000, createdAt: tick })
    expect(bracket.rules).toHaveLength(2)
    expect(bracket.rules[0].ocoGroupId).toBe(bracket.groupId)
    expect(bracket.rules[1].ocoGroupId).toBe(bracket.groupId)
  })

  it('triggers conditional entries once and expires stale entries', () => {
    const rule = createConditionalEntryRule({
      id: 'entry-1', stockId: 1, side: 'buy', quantity: 2, createdAt: tick - 1, expiresAt: tick + 10,
      conditions: [{ join: 'and', conditions: [{ metric: 'rsi14', operator: 'lt', value: 30 }] }],
    })
    const scheduled = createScheduledExitRule({ id: 'exit-1', stockId: 1, quantity: 2, createdAt: tick - 2, executeAt: tick })
    const result = evaluateAdvancedAutomation({
      conditionalEntries: [rule], scheduledExits: [scheduled], tick,
      contexts: [{ tick, stockId: 1, pricePaise: 1_000, dailyChangeBps: 0, indicators: { rsi14: 25 }, availableCashPaise: 100_000 }],
    })
    expect(result.triggeredEntries).toHaveLength(1)
    expect(result.triggeredExits).toHaveLength(1)
    expect(result.conditionalEntries[0].status).toBe('triggered')
  })

  it('calculates transparent transaction charges in paise', () => {
    const charge = calculateTransactionCharges({ instrument: 'equity', side: 'sell', notionalPaise: 1_000_000, config: { ...DEFAULT_TRANSACTION_CHARGE_CONFIG, enabled: true } })
    expect(charge.totalPaise).toBeGreaterThan(0)
    expect(charge.sttPaise).toBeGreaterThan(0)
    expect(charge.stampDutyPaise).toBe(0)
  })

  it('calculates combined equity and drawdown without fabricating option marks', () => {
    const first = createEquitySnapshot({ tick: tick, cashBalancePaise: 50_000, stockMarks: [{ stockId: 1, quantity: 10, averageCostPaise: 1_000, markPricePaise: 1_100 }], optionMarks: [], realisedPnlPaise: -100 })
    const second = createEquitySnapshot({ tick: tick + 1, cashBalancePaise: 50_000, stockMarks: [{ stockId: 1, quantity: 10, averageCostPaise: 1_000, markPricePaise: 900 }], optionMarks: [], realisedPnlPaise: -100, previousPeakEquityPaise: first.equityPaise })
    const history = appendEquitySnapshot(appendEquitySnapshot([], first), second)
    expect(second.equityPaise).toBeLessThan(first.equityPaise)
    expect(calculateMaximumDrawdownBps(history)).toBeGreaterThan(0)
  })

  it('blocks new risk after the daily loss limit', () => {
    const decision = evaluateRiskControls({ ...DEFAULT_RISK_CONTROL_CONFIG, enabled: true }, {
      equityPaise: 10_000_000, dailyPnlPaise: -1_000_000, currentExposurePaise: 0,
      proposedTradeNotionalPaise: 10_000, openPositions: 0, openOrders: 0,
    })
    expect(decision.allowed).toBe(false)
    expect(decision.halted).toBe(true)
  })

  it('evaluates deterministic indicator strategies and cooldowns', () => {
    const strategy: StrategyDefinition = {
      id: 'strat-1', name: 'RSI pullback', stockId: 1, enabled: true, createdAt: tick - 1,
      conditions: [{ join: 'and', conditions: [{ metric: 'rsi14', operator: 'lt', value: 30 }, { metric: 'pricePaise', operator: 'gt', value: 500 }] }],
      action: { side: 'buy', sizing: { type: 'fixed-quantity', quantity: 2 } },
      cooldownTicks: 5,
    }
    const context = { tick, stockId: 1, pricePaise: 1_000, dailyChangeBps: 0, indicators: { rsi14: 25 }, availableCashPaise: 100_000 }
    expect(evaluateStrategy(strategy, context)?.quantity).toBe(2)
    expect(evaluateStrategy({ ...strategy, lastTriggeredAt: tick - 1 }, context)).toBeNull()
  })

  it('generates reproducible contract-specific option depth and partial fills', () => {
    const contract: OptionContract = { id: 'OPT-1', underlyingStockId: 1, optionType: 'CE', strikePricePaise: 10_000, expiryDayIndex: 10, lotSize: 25 }
    const input = { seed: 'depth-seed', contract, tick, midPremiumPaise: 500, annualizedVolatility: 0.25 }
    const first = generateOptionDepth(input)
    const second = generateOptionDepth(input)
    expect(first).toEqual(second)
    const fill = executeOptionDepth({ depth: first, side: 'buy', lots: 100 })
    expect(fill.filledLots).toBeGreaterThan(0)
    expect(fill.remainingLots).toBeGreaterThanOrEqual(0)
  })

  it('marks multi-leg option plans for recovery after uneven execution', () => {
    const call: OptionContract = { id: 'CALL-1', underlyingStockId: 1, optionType: 'CE', strikePricePaise: 10_000, expiryDayIndex: 10, lotSize: 25 }
    const put: OptionContract = { id: 'PUT-1', underlyingStockId: 1, optionType: 'PE', strikePricePaise: 10_000, expiryDayIndex: 10, lotSize: 25 }
    const plan = createOptionStrategyPlan({ id: 'strat-opt-1', name: 'Straddle', createdAt: tick, legs: [{ id: 'call', contract: call, side: 'buy', lots: 1, limitPricePaise: 1_000 }, { id: 'put', contract: put, side: 'buy', lots: 1, limitPricePaise: 1_000 }] })
    const filled = recordOptionStrategyLegFill(plan, { legId: 'call', filledLots: 1, premiumPaise: 500, tick: tick + 1 })
    const rejected = markOptionStrategyLegTerminal(filled, { legId: 'put', status: 'rejected', reason: 'No liquidity', tick: tick + 2 })
    expect(rejected.status).toBe('recovery-required')
    expect(rejected.recoveryReason).toBe('No liquidity')
  })


  it('runs enabled strategies through the controller and records combined equity snapshots', () => {
    const game = createInitialGameState('strategy-controller-smoke', { stockCount: 3 })
    const stock = game.stocks[0]
    let controller = createSimulationController(game)
    const strategy: StrategyDefinition = {
      id: 'controller-strategy-1',
      name: 'Always above one paise',
      stockId: stock.id,
      enabled: false,
      createdAt: game.tick,
      conditions: [{ join: 'and', conditions: [{ metric: 'pricePaise', operator: 'gt', value: 1 }] }],
      action: { side: 'buy', sizing: { type: 'fixed-quantity', quantity: 1 } },
      cooldownTicks: 10,
    }
    controller = addControllerStrategy(controller, strategy)
    controller = setControllerStrategyEnabled(controller, strategy.id, true)
    controller = advanceControllerByMinutes(controller, 1)
    expect(controller.advancedTrading?.equitySnapshots).toHaveLength(1)
    expect(controller.tradingAccount.orders.some((order) => order.id.startsWith('AUTO:controller-strategy-1:'))).toBe(true)
    expect(controller.advancedTrading?.monitorEvents.some((event) => event.strategyId === strategy.id && event.type === 'triggered')).toBe(true)
  })

  it('charges stock executions when the user enables the fee model', () => {
    const game = createInitialGameState('stock-fees-controller', { stockCount: 3 })
    let controller = createSimulationController(game)
    controller = configureAdvancedTrading(controller, {
      riskConfig: { ...DEFAULT_RISK_CONTROL_CONFIG, enabled: false },
      chargeConfig: { ...DEFAULT_TRANSACTION_CHARGE_CONFIG, enabled: true },
    })
    controller = placeControllerOrder(controller, {
      stockId: game.stocks[0].id, side: 'buy', type: 'market', quantity: 1,
    }, 'stock-fee-order')
    controller = advanceControllerByMinutes(controller, 1)
    expect(controller.tradingAccount.orders.find((order) => order.id === 'stock-fee-order')?.status).toBe('filled')
    expect(controller.tradingAccount.chargeLedger?.length).toBeGreaterThan(0)
    expect(controller.advancedTrading?.chargeLedger.length).toBeGreaterThan(0)
  })

  it('records chronological strategy monitoring events and summaries', () => {
    const events = appendStrategyMonitorEvent([], { id: 'evt-1', strategyId: 's1', tick, type: 'triggered', message: 'Signal triggered' })
    const next = appendStrategyMonitorEvent(events, { id: 'evt-2', strategyId: 's1', tick: tick + 1, type: 'filled', message: 'Order filled', notionalPaise: 5_000 })
    expect(summarizeStrategyMonitor(next)).toMatchObject({ eventCount: 2, triggerCount: 1, fillCount: 1, tradedNotionalPaise: 5_000 })
  })
})
