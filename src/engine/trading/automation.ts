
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
  /** Shared identifier for a stop-loss / take-profit OCO pair. */
  ocoGroupId?: string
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

/** Validate rules at the automation-book boundary, including restored data. */
function validateAutomationRule(rule: AutomationRule): void {
  if (!rule || typeof rule !== 'object') {
    throw new TypeError('Automation rule must be an object')
  }

  validateCreation(rule.id, rule.stockId, rule.quantity, rule.createdAt)

  if (!['active', 'triggered', 'cancelled'].includes(rule.status)) {
    throw new TypeError(`Invalid automation status: ${String(rule.status)}`)
  }

  if (rule.ocoGroupId !== undefined) validateId(rule.ocoGroupId)

  switch (rule.type) {
    case 'stop-loss':
      validatePrice(rule.triggerPricePaise, 'Stop-loss price')
      break
    case 'take-profit':
      validatePrice(rule.targetPricePaise, 'Target price')
      break
    case 'trailing-stop':
      if (
        !Number.isSafeInteger(rule.trailingPercentBps) ||
        rule.trailingPercentBps <= 0 ||
        rule.trailingPercentBps >= 10_000
      ) {
        throw new RangeError('Trailing percentage must be between 1 and 9999 basis points')
      }
      validatePrice(rule.highestPricePaise, 'Trailing high-water price')
      validatePrice(rule.stopPricePaise, 'Trailing stop price')
      if (rule.stopPricePaise > rule.highestPricePaise) {
        throw new RangeError('Trailing stop price cannot exceed its high-water price')
      }
      break
    default:
      throw new TypeError(`Unsupported automation rule type: ${String((rule as { type?: unknown }).type)}`)
  }

  const hasTriggeredAt = rule.triggeredAt !== undefined
  const hasTriggeredPrice = rule.triggeredPricePaise !== undefined
  if (rule.status === 'triggered') {
    if (rule.triggeredAt === undefined || rule.triggeredPricePaise === undefined) {
      throw new Error('Triggered automation rules require trigger metadata')
    }
    if (!Number.isSafeInteger(rule.triggeredAt)) {
      throw new TypeError('Automation trigger tick must be a safe integer')
    }
    validatePrice(rule.triggeredPricePaise, 'Triggered market price')
    if (rule.triggeredAt < rule.createdAt) {
      throw new RangeError('Automation cannot trigger before its creation tick')
    }
  } else if (hasTriggeredAt || hasTriggeredPrice) {
    throw new Error('Only triggered automation rules may contain trigger metadata')
  }
}

/** Validate uniqueness and OCO-pair structure before processing a rule book. */
function validateAutomationBook(rules: AutomationRule[]): void {
  const ids = new Set<string>()
  const groups = new Map<string, AutomationRule[]>()

  for (const rule of rules) {
    validateAutomationRule(rule)
    if (ids.has(rule.id)) {
      throw new Error(`Automation rule ID already exists: ${rule.id}`)
    }
    ids.add(rule.id)
    if (rule.ocoGroupId) {
      const group = groups.get(rule.ocoGroupId) ?? []
      group.push(rule)
      groups.set(rule.ocoGroupId, group)
    }
  }

  for (const [groupId, group] of groups) {
    if (group.length !== 2) {
      throw new Error(`OCO group ${groupId} must contain exactly two rules`)
    }
    const stopLoss = group.find((rule) => rule.type === 'stop-loss')
    const takeProfit = group.find((rule) => rule.type === 'take-profit')
    if (!stopLoss || !takeProfit) {
      throw new Error(`OCO group ${groupId} must contain one stop-loss and one take-profit`)
    }
    if (stopLoss.stockId !== takeProfit.stockId || stopLoss.quantity !== takeProfit.quantity) {
      throw new Error(`OCO group ${groupId} must protect the same stock and quantity`)
    }
    const validStatuses =
      (stopLoss.status === 'active' && takeProfit.status === 'active') ||
      (stopLoss.status === 'triggered' && takeProfit.status === 'cancelled') ||
      (takeProfit.status === 'triggered' && stopLoss.status === 'cancelled') ||
      (stopLoss.status === 'cancelled' && takeProfit.status === 'cancelled')
    if (!validStatuses) {
      throw new Error(`OCO group ${groupId} has an inconsistent rule status`)
    }
  }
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
  validateAutomationBook(rules)
  validateAutomationRule(rule)
  validateUniqueId(rules, rule.id)
  return [...rules, rule]
}


/**
 * Link one active stop-loss and one active take-profit into an OCO pair.
 *
 * Both rules must refer to the same stock and quantity so they protect
 * the same position. The pair itself does not duplicate or reserve shares;
 * trading-account integration is responsible for one shared reservation.
 */
export function pairStopLossAndTakeProfit(
  rules: AutomationRule[],
  stopLossRuleId: string,
  takeProfitRuleId: string,
  groupId: string,
): AutomationRule[] {
  validateId(groupId)

  if (stopLossRuleId === takeProfitRuleId) {
    throw new Error('OCO rules must have different IDs')
  }

  if (rules.some((rule) => rule.ocoGroupId === groupId)) {
    throw new Error(`OCO group ID already exists: ${groupId}`)
  }

  const stopLoss = rules.find((rule) => rule.id === stopLossRuleId)
  const takeProfit = rules.find((rule) => rule.id === takeProfitRuleId)

  if (!stopLoss || !takeProfit) {
    throw new Error('Both OCO rules must exist')
  }

  if (stopLoss.type !== 'stop-loss') {
    throw new Error('First OCO rule must be a stop-loss')
  }

  if (takeProfit.type !== 'take-profit') {
    throw new Error('Second OCO rule must be a take-profit')
  }

  if (stopLoss.status !== 'active' || takeProfit.status !== 'active') {
    throw new Error('Only active rules can be paired as OCO')
  }

  if (stopLoss.stockId !== takeProfit.stockId) {
    throw new Error('OCO rules must reference the same stock')
  }

  if (stopLoss.quantity !== takeProfit.quantity) {
    throw new Error('OCO rules must have the same quantity')
  }

  if (stopLoss.ocoGroupId || takeProfit.ocoGroupId) {
    throw new Error('An automation rule can belong to only one OCO pair')
  }

  return rules.map((rule) =>
    rule.id === stopLossRuleId || rule.id === takeProfitRuleId
      ? { ...rule, ocoGroupId: groupId }
      : rule,
  )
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

  const target = rules[index]
  const groupId = target.ocoGroupId

  // Cancelling either leg of an OCO pair cancels the entire pair.
  return rules.map((rule) =>
    rule.status === 'active' &&
    (rule.id === ruleId || (groupId !== undefined && rule.ocoGroupId === groupId))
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
  validateAutomationBook(rules)

  const quoteMap = new Map<string, PriceSnapshot>()
  for (const snapshot of snapshots) {
    validateStockId(snapshot.stockId)
    validatePrice(snapshot.pricePaise, 'Market price')
    if (!Number.isSafeInteger(snapshot.tick)) {
      throw new TypeError('Market snapshot tick must be a safe integer')
    }
    const key = stockKey(snapshot.stockId)
    if (quoteMap.has(key)) {
      throw new Error(`Duplicate market snapshot for stock: ${key}`)
    }
    quoteMap.set(key, snapshot)
  }

  const triggers: AutomationTrigger[] = []
  const triggeredOcoWinners = new Map<string, string>()

  const evaluatedRules = rules.map((rule): AutomationRule => {
    if (rule.status !== 'active') {
      return rule
    }

    if (
      rule.ocoGroupId &&
      triggeredOcoWinners.has(rule.ocoGroupId)
    ) {
      return { ...rule, status: 'cancelled' }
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

    if (rule.ocoGroupId) {
      triggeredOcoWinners.set(rule.ocoGroupId, rule.id)
    }

    return {
      ...updatedRule,
      status: 'triggered',
      triggeredAt: snapshot.tick,
      triggeredPricePaise: snapshot.pricePaise,
    }
  })

  // If the winning leg appeared later in the array, cancel its sibling here.
  const updatedRules = evaluatedRules.map((rule) => {
    if (
      rule.status === 'active' &&
      rule.ocoGroupId &&
      triggeredOcoWinners.has(rule.ocoGroupId) &&
      triggeredOcoWinners.get(rule.ocoGroupId) !== rule.id
    ) {
      return { ...rule, status: 'cancelled' as const }
    }

    return rule
  })

  return {
    rules: updatedRules,
    triggers,
  }
}
