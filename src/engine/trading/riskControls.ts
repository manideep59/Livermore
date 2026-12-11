/**
 * Portfolio-level trading guardrails. This module is pure and serializable.
 */
export interface RiskControlConfig {
  enabled: boolean
  maxDailyLossPaise: number
  maxExposureBps: number
  maxTradeAllocationBps: number
  maxOpenPositions: number
  maxOpenOrders: number
}

export interface RiskControlContext {
  equityPaise: number
  dailyPnlPaise: number
  currentExposurePaise: number
  proposedTradeNotionalPaise: number
  openPositions: number
  openOrders: number
}

export interface RiskControlDecision {
  allowed: boolean
  halted: boolean
  reasons: string[]
  exposureAfterTradePaise: number
}

export const DEFAULT_RISK_CONTROL_CONFIG: RiskControlConfig = {
  enabled: false,
  maxDailyLossPaise: 10_000_00,
  maxExposureBps: 8_000,
  maxTradeAllocationBps: 2_000,
  maxOpenPositions: 20,
  maxOpenOrders: 50,
}

function nonNegative(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`)
}

export function validateRiskControlConfig(config: RiskControlConfig): void {
  if (!config || typeof config.enabled !== 'boolean') throw new TypeError('Risk configuration is invalid')
  nonNegative(config.maxDailyLossPaise, 'Maximum daily loss')
  for (const [name, value] of [
    ['Maximum exposure', config.maxExposureBps],
    ['Maximum trade allocation', config.maxTradeAllocationBps],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) throw new RangeError(`${name} must be between 0 and 10000 basis points`)
  }
  nonNegative(config.maxOpenPositions, 'Maximum open positions')
  nonNegative(config.maxOpenOrders, 'Maximum open orders')
}

export function evaluateRiskControls(
  config: RiskControlConfig,
  context: RiskControlContext,
): RiskControlDecision {
  validateRiskControlConfig(config)
  for (const [name, value] of Object.entries(context)) {
    if (name === 'dailyPnlPaise') {
      if (!Number.isSafeInteger(value)) throw new RangeError('Daily P&L must be a safe integer')
    } else {
      nonNegative(value, name)
    }
  }
  if (context.equityPaise <= 0) throw new RangeError('Equity must be positive')

  const exposureAfterTradePaise = context.currentExposurePaise + context.proposedTradeNotionalPaise
  if (!Number.isSafeInteger(exposureAfterTradePaise)) throw new RangeError('Exposure exceeds safe integer limits')
  if (!config.enabled) return { allowed: true, halted: false, reasons: [], exposureAfterTradePaise }

  const reasons: string[] = []
  const halted = context.dailyPnlPaise <= -config.maxDailyLossPaise
  if (halted) reasons.push('Maximum daily loss reached')
  if (exposureAfterTradePaise * 10_000 > context.equityPaise * config.maxExposureBps) reasons.push('Maximum portfolio exposure would be exceeded')
  if (context.proposedTradeNotionalPaise * 10_000 > context.equityPaise * config.maxTradeAllocationBps) reasons.push('Maximum per-trade allocation would be exceeded')
  if (context.openPositions >= config.maxOpenPositions) reasons.push('Maximum open positions reached')
  if (context.openOrders >= config.maxOpenOrders) reasons.push('Maximum open orders reached')

  return { allowed: reasons.length === 0, halted, reasons, exposureAfterTradePaise }
}
