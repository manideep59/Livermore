/**
 * Advanced stock automation helpers: bracket protection, conditional entries,
 * and scheduled exits. Evaluation is deterministic and has no browser dependency.
 */
import type { StockId } from '../market/candles'
import type { Tick } from '../clock'
import {
  createStopLossRule,
  createTakeProfitRule,
  pairStopLossAndTakeProfit,
  type AutomationRule,
} from './automation'
import type { StrategyConditionGroup, StrategyMarketContext } from './strategy'

export interface ConditionalEntryRule {
  id: string
  stockId: StockId
  side: 'buy' | 'sell'
  quantity: number
  conditions: StrategyConditionGroup[]
  createdAt: Tick
  expiresAt?: Tick
  status: 'active' | 'triggered' | 'cancelled' | 'expired'
  triggeredAt?: Tick
  triggeredPricePaise?: number
}

export interface ScheduledExitRule {
  id: string
  stockId: StockId
  quantity: number
  executeAt: Tick
  createdAt: Tick
  status: 'active' | 'triggered' | 'cancelled'
  triggeredAt?: Tick
}

export interface AdvancedAutomationEvaluation {
  conditionalEntries: ConditionalEntryRule[]
  scheduledExits: ScheduledExitRule[]
  triggeredEntries: ConditionalEntryRule[]
  triggeredExits: ScheduledExitRule[]
}

function validatePositive(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} must be a positive safe integer`)
}

function evaluateGroups(groups: StrategyConditionGroup[], context: StrategyMarketContext): boolean {
  if (groups.length === 0) throw new Error('Conditional entry requires at least one condition group')
  const valueFor = (metric: string): number | undefined => {
    if (metric === 'pricePaise') return context.pricePaise
    if (metric === 'dailyChangeBps') return context.dailyChangeBps
    return context.indicators[metric as keyof typeof context.indicators]
  }
  return groups.every((group) => {
    if (group.conditions.length === 0) throw new Error('Conditional entry groups cannot be empty')
    const results = group.conditions.map((condition) => {
      const value = valueFor(condition.metric)
      if (value === undefined) return false
      switch (condition.operator) {
        case 'gt': return value > condition.value
        case 'gte': return value >= condition.value
        case 'lt': return value < condition.value
        case 'lte': return value <= condition.value
        case 'crosses-above': return condition.previousValue !== undefined && condition.previousValue <= condition.value && value > condition.value
        case 'crosses-below': return condition.previousValue !== undefined && condition.previousValue >= condition.value && value < condition.value
      }
    })
    return group.join === 'and' ? results.every(Boolean) : results.some(Boolean)
  })
}

export function createConditionalEntryRule(input: Omit<ConditionalEntryRule, 'status'>): ConditionalEntryRule {
  if (!input.id.trim()) throw new TypeError('Conditional entry ID is required')
  validatePositive(input.quantity, 'Conditional entry quantity')
  if (!Number.isSafeInteger(input.createdAt)) throw new TypeError('Conditional entry creation tick must be a safe integer')
  if (input.expiresAt !== undefined && (!Number.isSafeInteger(input.expiresAt) || input.expiresAt <= input.createdAt)) throw new RangeError('Conditional entry expiry must be after creation')
  if (!input.conditions.length) throw new Error('Conditional entry requires conditions')
  return { ...input, status: 'active' }
}

export function createScheduledExitRule(input: Omit<ScheduledExitRule, 'status'>): ScheduledExitRule {
  if (!input.id.trim()) throw new TypeError('Scheduled exit ID is required')
  validatePositive(input.quantity, 'Scheduled exit quantity')
  if (!Number.isSafeInteger(input.createdAt) || !Number.isSafeInteger(input.executeAt) || input.executeAt <= input.createdAt) throw new RangeError('Scheduled exit must execute after creation')
  return { ...input, status: 'active' }
}

export function createBracketProtection(input: {
  id: string
  stockId: StockId
  quantity: number
  stopLossPaise: number
  targetPaise: number
  createdAt: Tick
}): { groupId: string; rules: AutomationRule[] } {
  const groupId = `BRACKET:${input.id}`
  const stop = createStopLossRule(`${input.id}:SL`, input.stockId, input.quantity, input.stopLossPaise, input.createdAt)
  const target = createTakeProfitRule(`${input.id}:TP`, input.stockId, input.quantity, input.targetPaise, input.createdAt)
  const paired = pairStopLossAndTakeProfit([stop, target], stop.id, target.id, groupId)
  return { groupId, rules: paired }
}

export function evaluateAdvancedAutomation(input: {
  conditionalEntries: ConditionalEntryRule[]
  scheduledExits: ScheduledExitRule[]
  contexts: StrategyMarketContext[]
  tick: Tick
}): AdvancedAutomationEvaluation {
  if (!Number.isSafeInteger(input.tick)) throw new TypeError('Evaluation tick must be a safe integer')
  const contexts = new Map(input.contexts.map((context) => [String(context.stockId), context]))
  if (contexts.size !== input.contexts.length) throw new Error('Duplicate market context for stock')
  const triggeredEntries: ConditionalEntryRule[] = []
  const triggeredExits: ScheduledExitRule[] = []
  const conditionalEntries = input.conditionalEntries.map((rule) => {
    if (rule.status !== 'active' || input.tick < rule.createdAt) return rule
    if (rule.expiresAt !== undefined && input.tick >= rule.expiresAt) return { ...rule, status: 'expired' as const }
    const context = contexts.get(String(rule.stockId))
    if (!context || !evaluateGroups(rule.conditions, context)) return rule
    const triggered = { ...rule, status: 'triggered' as const, triggeredAt: input.tick, triggeredPricePaise: context.pricePaise }
    triggeredEntries.push(triggered)
    return triggered
  })
  const scheduledExits = input.scheduledExits.map((rule) => {
    if (rule.status !== 'active' || input.tick < rule.executeAt) return rule
    const triggered = { ...rule, status: 'triggered' as const, triggeredAt: input.tick }
    triggeredExits.push(triggered)
    return triggered
  })
  return { conditionalEntries, scheduledExits, triggeredEntries, triggeredExits }
}
