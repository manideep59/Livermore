
import type { Tick } from '../clock'
import type { StockId } from '../market/candles'
import type { PriceSnapshot } from './orders'

export type AutomationStatus = 'active' | 'triggered' | 'cancelled'

interface AutomationRuleBase {
  id: string
  stockId: StockId
  quantity: number
  createdAt: Tick
  status: AutomationStatus
  triggeredAt?: Tick
  triggeredPricePaise?: number
}

export interface StopLossRule extends AutomationRuleBase {
  type: 'stop-loss'
  triggerPricePaise: number
}

export interface TakeProfitRule extends AutomationRuleBase {
  type: 'take-profit'
  targetPricePaise: number
}

export interface TrailingStopRule extends AutomationRuleBase {
  type: 'trailing-stop'
  trailingPercentBps: number
  highestPricePaise: number
  stopPricePaise: number
}

export type AutomationRule =
  | StopLossRule
  | TakeProfitRule
  | TrailingStopRule

export interface AutomationTrigger {
  ruleId: string
  ruleType: AutomationRule['type']
  stockId: StockId
  quantity: number
  triggeredAt: Tick
  triggeredPricePaise: number
}

export interface AutomationProcessingResult {
  rules: AutomationRule[]
  triggers: AutomationTrigger[]
}

function validateId(id: string): void {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('Automation rule ID cannot be empty')
  }
}

function validateStockId(stockId: StockId): void {
  if (
    typeof stockId === 'string' &&
    !stockId.trim()
  ) {
    throw new TypeError('Stock ID cannot be empty')
  }

  if (
    typeof stockId === 'number' &&
    !Number.isSafeInteger(stockId)
  ) {
    throw new TypeError('Numeric stock ID must be a safe integer')
  }
}

function validatePositiveInteger(
  value: number,
  field: string,
): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${field} must be a positive safe integer`)
  }
}

function validateCreation(
  id: string,
  stockId: StockId,
  quantity: number,
  createdAt: Tick,
): void {
  validateId(id)
  validateStockId(stockId)
  validatePositiveInteger(quantity, 'Quantity')

  if (!Number.isSafeInteger(createdAt)) {
    throw new TypeError('Creation tick must be a safe integer')
  }
}

function validatePrice(pricePaise: number, field: string): void {
  validatePositiveInteger(pricePaise, field)
}

function validateUniqueId(
  rules: AutomationRule[],
  id: string,
): void {
  if (rules.some((rule) => rule.id === id)) {
    throw new Error(`Automation rule ID already exists: ${id}`)
  }
}

function stockKey(stockId: StockId): string {
  return String(stockId)
}

export function createStopLossRule(
  id: string,
  stockId: StockId,
  quantity: number,
  triggerPricePaise: number,
  createdAt: Tick,
): StopLossRule {
  validateCreation(id, stockId, quantity, createdAt)
  validatePrice(triggerPricePaise, 'Stop-loss price')

  return {
    id,
    stockId,
    quantity,
    type: 'stop-loss',
    triggerPricePaise,
    createdAt,
    status: 'active',
  }
}

export function createTakeProfitRule(
  id: string,
  stockId: StockId,
  quantity: number,
  targetPricePaise: number,
  createdAt: Tick,
): TakeProfitRule {
  validateCreation(id, stockId, quantity, createdAt)
  validatePrice(targetPricePaise, 'Target price')

  return {
    id,
    stockId,
    quantity,
    type: 'take-profit',
    targetPricePaise,
    createdAt,
    status: 'active',
  }
}

/**
 * trailingPercentBps uses basis points:
 * 100 bps = 1%, 500 bps = 5%, 1000 bps = 10%.
 */
export function createTrailingStopRule(
  id: string,
  stockId: StockId,
  quantity: number,
  currentPricePaise: number,
  trailingPercentBps: number,
  createdAt: Tick,
): TrailingStopRule {
  validateCreation(id, stockId, quantity, createdAt)
  validatePrice(currentPricePaise, 'Current price')

  if (
    !Number.isSafeInteger(trailingPercentBps) ||
    trailingPercentBps <= 0 ||
    trailingPercentBps >= 10_000
  ) {
    throw new RangeError(
      'Trailing percentage must be between 1 and 9999 basis points',
    )
  }

  const stopPricePaise = Math.floor(
    currentPricePaise * (10_000 - trailingPercentBps) / 10_000,
  )

  validatePrice(stopPricePaise, 'Trailing stop price')

  return {
    id,
    stockId,
    quantity,
    type: 'trailing-stop',
    trailingPercentBps,
    highestPricePaise: currentPricePaise,
    stopPricePaise,
    createdAt,
    status: 'active',
  }
}

/** Add a new rule to the automation book. */
export function addAutomationRule(
  rules: AutomationRule[],
  rule: AutomationRule,
): AutomationRule[] {
  validateUniqueId(rules, rule.id)
  return [...rules, rule]
}

/** Cancel an active rule. Triggered rules cannot be cancelled. */
export function cancelAutomationRule(
  rules: AutomationRule[],
  ruleId: string,
): AutomationRule[] {
  const index = rules.findIndex((rule) => rule.id === ruleId)

  if (index === -1) {
    throw new Error(`Automation rule not found: ${ruleId}`)
  }

  if (rules[index].status !== 'active') {
    throw new Error('Only active automation rules can be cancelled')
  }

  return rules.map((rule) =>
    rule.id === ruleId
      ? { ...rule, status: 'cancelled' as const }
      : rule,
  )
}

function shouldTrigger(
  rule: AutomationRule,
  pricePaise: number,
): boolean {
  switch (rule.type) {
    case 'stop-loss':
      return pricePaise <= rule.triggerPricePaise

    case 'take-profit':
      return pricePaise >= rule.targetPricePaise

    case 'trailing-stop':
      return pricePaise <= rule.stopPricePaise
  }
}

/**
 * Evaluate active rules against market snapshots.
 *
 * Trailing stops update their high-water mark when the price rises.
 * Their stop price can move upward, but never downward.
 *
 * Each rule can trigger only once.
 */
export function processAutomationRules(
  rules: AutomationRule[],
  snapshots: PriceSnapshot[],
): AutomationProcessingResult {
  const quoteMap = new Map(
    snapshots.map((snapshot) => [
      stockKey(snapshot.stockId),
      snapshot,
    ]),
  )

  const triggers: AutomationTrigger[] = []

  const updatedRules = rules.map((rule): AutomationRule => {
    if (rule.status !== 'active') {
      return rule
    }

    const snapshot = quoteMap.get(stockKey(rule.stockId))

    if (!snapshot || snapshot.tick < rule.createdAt) {
      return rule
    }

    validatePrice(snapshot.pricePaise, 'Market price')

    let updatedRule = rule

    if (rule.type === 'trailing-stop') {
      const newHighestPrice = Math.max(
        rule.highestPricePaise,
        snapshot.pricePaise,
      )

      const calculatedStop = Math.floor(
        newHighestPrice *
          (10_000 - rule.trailingPercentBps) /
          10_000,
      )

      const newStopPrice = Math.max(
        rule.stopPricePaise,
        calculatedStop,
      )

      updatedRule = {
        ...rule,
        highestPricePaise: newHighestPrice,
        stopPricePaise: newStopPrice,
      }
    }

    if (!shouldTrigger(updatedRule, snapshot.pricePaise)) {
      return updatedRule
    }

    triggers.push({
      ruleId: rule.id,
      ruleType: rule.type,
      stockId: rule.stockId,
      quantity: rule.quantity,
      triggeredAt: snapshot.tick,
      triggeredPricePaise: snapshot.pricePaise,
    })

    return {
      ...updatedRule,
      status: 'triggered',
      triggeredAt: snapshot.tick,
      triggeredPricePaise: snapshot.pricePaise,
    }
  })

  return {
    rules: updatedRules,
    triggers,
  }
}
