/**
 * Serializable aggregate state for Step 10.10 advanced trading features.
 * Optional on controller snapshots so earlier saves remain restorable.
 */
import type { EquitySnapshot } from './equitySnapshots'
import { validateTransactionChargeConfig, type TransactionChargeConfig, type TransactionChargeRecord } from './charges'
import { validateRiskControlConfig, type RiskControlConfig } from './riskControls'
import { validateStrategy, type StrategyDefinition } from './strategy'
import type { ConditionalEntryRule, ScheduledExitRule } from './advancedAutomation'
import type { OptionStrategyPlan } from './optionsStrategyAutomation'
import type { StrategyMonitorEvent } from './strategyMonitoring'

export interface AdvancedTradingState {
  schemaVersion: 1
  strategies: StrategyDefinition[]
  conditionalEntryRules: ConditionalEntryRule[]
  scheduledExitRules: ScheduledExitRule[]
  optionStrategyPlans: OptionStrategyPlan[]
  riskConfig: RiskControlConfig
  chargeConfig: TransactionChargeConfig
  chargeLedger: TransactionChargeRecord[]
  equitySnapshots: EquitySnapshot[]
  monitorEvents: StrategyMonitorEvent[]
  tradingHalted: boolean
  haltReasons: string[]
}

export function createAdvancedTradingState(
  riskConfig: RiskControlConfig,
  chargeConfig: TransactionChargeConfig,
): AdvancedTradingState {
  return {
    schemaVersion: 1,
    strategies: [],
    conditionalEntryRules: [],
    scheduledExitRules: [],
    optionStrategyPlans: [],
    riskConfig: { ...riskConfig },
    chargeConfig: {
      enabled: chargeConfig.enabled,
      equity: { ...chargeConfig.equity },
      option: { ...chargeConfig.option },
    },
    chargeLedger: [],
    equitySnapshots: [],
    monitorEvents: [],
    tradingHalted: false,
    haltReasons: [],
  }
}

export function assertValidAdvancedTradingState(value: unknown): asserts value is AdvancedTradingState {
  if (!value || typeof value !== 'object') throw new TypeError('Advanced trading state must be an object')
  const state = value as Partial<AdvancedTradingState>
  if (state.schemaVersion !== 1) throw new Error('Unsupported advanced trading state version')
  for (const field of ['strategies', 'conditionalEntryRules', 'scheduledExitRules', 'optionStrategyPlans', 'chargeLedger', 'equitySnapshots', 'monitorEvents', 'haltReasons'] as const) {
    if (!Array.isArray(state[field])) throw new TypeError(`Advanced trading ${field} must be an array`)
  }
  if (typeof state.tradingHalted !== 'boolean') throw new TypeError('Advanced trading halt status must be boolean')
  if (!state.riskConfig || !state.chargeConfig) throw new TypeError('Advanced trading configuration is missing')
  const complete = state as AdvancedTradingState
  validateRiskControlConfig(complete.riskConfig)
  validateTransactionChargeConfig(complete.chargeConfig)
  const strategyIds = new Set<string>()
  for (const strategy of complete.strategies) {
    validateStrategy(strategy)
    if (!strategy.id.trim() || strategyIds.has(strategy.id)) throw new Error('Advanced trading strategy IDs must be unique')
    strategyIds.add(strategy.id)
  }
  const snapshotTicks = complete.equitySnapshots.map((snapshot) => snapshot.tick)
  if (snapshotTicks.some((tick, index) => !Number.isSafeInteger(tick) || (index > 0 && tick <= snapshotTicks[index - 1]))) {
    throw new Error('Advanced equity snapshots must have strictly increasing ticks')
  }
  const ruleIds = new Set<string>()
  for (const rule of [...complete.conditionalEntryRules, ...complete.scheduledExitRules]) {
    if (!rule.id.trim() || ruleIds.has(rule.id) || !Number.isSafeInteger(rule.createdAt)) throw new Error('Advanced automation rule IDs or timestamps are invalid')
    ruleIds.add(rule.id)
  }
  for (const plan of complete.optionStrategyPlans) {
    const planStatuses = ['draft', 'working', 'partially-filled', 'filled', 'recovery-required', 'cancelled', 'closed']
    if (!plan.id.trim() || !plan.name.trim() || !Number.isSafeInteger(plan.createdAt) || !Number.isSafeInteger(plan.updatedAt) || plan.legs.length < 2 || !planStatuses.includes(plan.status)) {
      throw new Error('Options strategy plan is invalid')
    }
    const legIds = new Set<string>()
    for (const leg of plan.legs) {
      const legStatuses = ['pending', 'partially-filled', 'filled', 'cancelled', 'rejected']
      if (!leg.id.trim() || legIds.has(leg.id) || !Number.isSafeInteger(leg.lots) || leg.lots <= 0
        || !Number.isSafeInteger(leg.filledLots) || leg.filledLots < 0 || leg.filledLots > leg.lots
        || !Number.isSafeInteger(leg.limitPricePaise) || leg.limitPricePaise <= 0
        || !legStatuses.includes(leg.status)) throw new Error('Options strategy leg is invalid')
      legIds.add(leg.id)
    }
    if (plan.recoveredLotsByLeg !== undefined) {
      if (!plan.recoveredLotsByLeg || typeof plan.recoveredLotsByLeg !== 'object' || Array.isArray(plan.recoveredLotsByLeg)) {
        throw new Error('Options strategy recovery progress is invalid')
      }
      for (const [legId, recoveredLots] of Object.entries(plan.recoveredLotsByLeg)) {
        const leg = plan.legs.find((item) => item.id === legId)
        if (!leg || !Number.isSafeInteger(recoveredLots) || recoveredLots < 0 || recoveredLots > leg.filledLots) {
          throw new Error(`Options strategy recovered lots are invalid: ${legId}`)
        }
      }
    }
  }
  const chargeIds = new Set<string>()
  for (const record of complete.chargeLedger) {
    if (!record.id.trim() || chargeIds.has(record.id) || !record.orderId.trim() || !Number.isSafeInteger(record.tick) || !Number.isSafeInteger(record.breakdown.totalPaise) || record.breakdown.totalPaise < 0) throw new Error('Transaction charge ledger contains an invalid record')
    chargeIds.add(record.id)
  }
  const eventIds = new Set<string>()
  for (const event of complete.monitorEvents) {
    if (!event.id.trim() || eventIds.has(event.id) || !Number.isSafeInteger(event.tick) || !event.strategyId.trim() || !event.message.trim()) throw new Error('Advanced trading monitor event IDs or metadata are invalid')
    eventIds.add(event.id)
  }
  for (const reason of complete.haltReasons) {
    if (typeof reason !== 'string' || !reason.trim()) throw new TypeError('Risk halt reasons must be non-empty strings')
  }
}
