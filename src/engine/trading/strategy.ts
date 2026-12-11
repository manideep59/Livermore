/**
 * Deterministic rule-based strategy definitions and signal evaluation.
 * Indicator values are supplied by the caller from recorded market history.
 */
import type { StockId } from '../market/candles'
import type { Tick } from '../clock'

export type StrategyOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'crosses-above' | 'crosses-below'
export type StrategyMetric = 'pricePaise' | 'dailyChangeBps' | 'rsi14' | 'ema20' | 'ema50' | 'macdHistogram'

export interface StrategyCondition {
  metric: StrategyMetric
  operator: StrategyOperator
  value: number
  previousValue?: number
}

export interface StrategyConditionGroup {
  join: 'and' | 'or'
  conditions: StrategyCondition[]
}

export interface StrategyDefinition {
  id: string
  name: string
  stockId: StockId
  enabled: boolean
  createdAt: Tick
  conditions: StrategyConditionGroup[]
  action: { side: 'buy' | 'sell'; sizing: { type: 'fixed-quantity'; quantity: number } | { type: 'cash-bps'; basisPoints: number } }
  cooldownTicks: number
  lastTriggeredAt?: Tick
}

export interface StrategyMarketContext {
  tick: Tick
  stockId: StockId
  pricePaise: number
  dailyChangeBps: number
  indicators: Partial<Record<Exclude<StrategyMetric, 'pricePaise' | 'dailyChangeBps'>, number>>
  previousIndicators?: Partial<Record<Exclude<StrategyMetric, 'pricePaise' | 'dailyChangeBps'>, number>>
  availableCashPaise: number
}

export interface StrategySignal {
  strategyId: string
  stockId: StockId
  side: 'buy' | 'sell'
  quantity: number
  referencePricePaise: number
  notionalPaise: number
  triggeredAt: Tick
}

function validNumber(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite`)
}

export function validateStrategy(strategy: StrategyDefinition): void {
  if (!strategy.id.trim() || !strategy.name.trim()) throw new TypeError('Strategy ID and name are required')
  if (!Number.isSafeInteger(strategy.createdAt)) throw new TypeError('Strategy creation tick must be a safe integer')
  if (!Number.isSafeInteger(strategy.cooldownTicks) || strategy.cooldownTicks < 0) throw new RangeError('Strategy cooldown must be a non-negative integer')
  if (strategy.conditions.length === 0) throw new Error('Strategy requires at least one condition group')
  for (const group of strategy.conditions) {
    if (!group.conditions.length) throw new Error('Strategy condition groups cannot be empty')
    for (const condition of group.conditions) {
      validNumber(condition.value, 'Condition value')
      if (condition.previousValue !== undefined) validNumber(condition.previousValue, 'Previous condition value')
    }
  }
  if (strategy.action.sizing.type === 'fixed-quantity' && (!Number.isSafeInteger(strategy.action.sizing.quantity) || strategy.action.sizing.quantity <= 0)) throw new RangeError('Fixed strategy quantity must be positive')
  if (strategy.action.sizing.type === 'cash-bps' && (!Number.isSafeInteger(strategy.action.sizing.basisPoints) || strategy.action.sizing.basisPoints <= 0 || strategy.action.sizing.basisPoints > 10_000)) throw new RangeError('Cash sizing must be between 1 and 10000 basis points')
}

function metricValue(metric: StrategyMetric, context: StrategyMarketContext): number | undefined {
  if (metric === 'pricePaise') return context.pricePaise
  if (metric === 'dailyChangeBps') return context.dailyChangeBps
  return context.indicators[metric]
}

function conditionMatches(condition: StrategyCondition, context: StrategyMarketContext): boolean {
  const current = metricValue(condition.metric, context)
  if (current === undefined) return false
  switch (condition.operator) {
    case 'gt': return current > condition.value
    case 'gte': return current >= condition.value
    case 'lt': return current < condition.value
    case 'lte': return current <= condition.value
    case 'crosses-above': {
      const previous = condition.previousValue ?? (condition.metric === 'pricePaise' || condition.metric === 'dailyChangeBps' ? undefined : context.previousIndicators?.[condition.metric])
      return previous !== undefined && previous <= condition.value && current > condition.value
    }
    case 'crosses-below': {
      const previous = condition.previousValue ?? (condition.metric === 'pricePaise' || condition.metric === 'dailyChangeBps' ? undefined : context.previousIndicators?.[condition.metric])
      return previous !== undefined && previous >= condition.value && current < condition.value
    }
  }
}

export function evaluateStrategy(
  strategy: StrategyDefinition,
  context: StrategyMarketContext,
): StrategySignal | null {
  validateStrategy(strategy)
  if (!strategy.enabled || context.stockId !== strategy.stockId || context.tick < strategy.createdAt) return null
  if (strategy.lastTriggeredAt !== undefined && context.tick - strategy.lastTriggeredAt < strategy.cooldownTicks) return null
  validNumber(context.pricePaise, 'Market price')
  if (!Number.isSafeInteger(context.pricePaise) || context.pricePaise <= 0) throw new RangeError('Market price must be positive integer paise')

  const groupResults = strategy.conditions.map((group) => {
    const matches = group.conditions.map((condition) => conditionMatches(condition, context))
    return group.join === 'and' ? matches.every(Boolean) : matches.some(Boolean)
  })
  if (!groupResults.every(Boolean)) return null

  let quantity = strategy.action.sizing.type === 'fixed-quantity'
    ? strategy.action.sizing.quantity
    : Math.floor(context.availableCashPaise * strategy.action.sizing.basisPoints / 10_000 / context.pricePaise)
  if (strategy.action.side === 'sell' && strategy.action.sizing.type === 'cash-bps') quantity = 0
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return null
  const notionalPaise = quantity * context.pricePaise
  if (!Number.isSafeInteger(notionalPaise)) throw new RangeError('Strategy notional exceeds safe integer limits')
  return {
    strategyId: strategy.id,
    stockId: strategy.stockId,
    side: strategy.action.side,
    quantity,
    referencePricePaise: context.pricePaise,
    notionalPaise,
    triggeredAt: context.tick,
  }
}


/** Calculate common indicators from chronological closing prices. */
export function calculateStrategyIndicators(prices: number[]): {
  rsi14?: number
  ema20?: number
  ema50?: number
  macdHistogram?: number
} {
  if (prices.some((price) => !Number.isFinite(price) || price <= 0)) throw new RangeError('Indicator prices must be positive and finite')
  const ema = (values: number[], period: number): number | undefined => {
    if (values.length < period) return undefined
    const alpha = 2 / (period + 1)
    let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period
    for (const value of values.slice(period)) result = value * alpha + result * (1 - alpha)
    return result
  }
  const emaSeries = (values: number[], period: number): number[] => {
    if (values.length < period) return []
    const alpha = 2 / (period + 1)
    let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period
    const result = Array.from({ length: period - 1 }, () => Number.NaN)
    result.push(current)
    for (const value of values.slice(period)) {
      current = value * alpha + current * (1 - alpha)
      result.push(current)
    }
    return result
  }
  let rsi14: number | undefined
  if (prices.length >= 15) {
    let gains = 0
    let losses = 0
    for (let index = prices.length - 14; index < prices.length; index++) {
      const change = prices[index] - prices[index - 1]
      if (change > 0) gains += change
      else losses -= change
    }
    const averageGain = gains / 14
    const averageLoss = losses / 14
    rsi14 = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss)
  }
  const ema20 = ema(prices, 20)
  const ema50 = ema(prices, 50)
  let macdHistogram: number | undefined
  const fast = emaSeries(prices, 12)
  const slow = emaSeries(prices, 26)
  const macd = fast.map((value, index) => Number.isFinite(value) && Number.isFinite(slow[index]) ? value - slow[index] : Number.NaN)
  const validMacd = macd.filter(Number.isFinite)
  const signal = ema(validMacd, 9)
  if (signal !== undefined && macd.length > 0) {
    const latestMacd = macd[macd.length - 1]
    if (Number.isFinite(latestMacd)) macdHistogram = latestMacd - signal
  }
  return {
    ...(rsi14 !== undefined ? { rsi14 } : {}),
    ...(ema20 !== undefined ? { ema20 } : {}),
    ...(ema50 !== undefined ? { ema50 } : {}),
    ...(macdHistogram !== undefined ? { macdHistogram } : {}),
  }
}
