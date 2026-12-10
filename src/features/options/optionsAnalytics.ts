import type { OptionType } from '../../engine/options/contracts'

export interface StrategyLeg {
  optionType: OptionType
  side: 'long' | 'short'
  strikePricePaise: number
  premiumPaise: number
  quantity: number
}

export interface StrategyPayoffPoint {
  underlyingPricePaise: number
  pnlPaise: number
}

/** Expiry P&L, excluding fees, taxes and funding costs. */
export function calculateStrategyPayoff(
  legs: StrategyLeg[],
  underlyingPricePaise: number,
): number {
  if (!Number.isFinite(underlyingPricePaise) || underlyingPricePaise < 0) {
    throw new Error('Underlying price must be non-negative and finite')
  }
  return legs.reduce((total, leg) => {
    if (!Number.isSafeInteger(leg.strikePricePaise) || leg.strikePricePaise <= 0
      || !Number.isSafeInteger(leg.premiumPaise) || leg.premiumPaise < 0
      || !Number.isSafeInteger(leg.quantity) || leg.quantity <= 0) {
      throw new Error('Strategy legs require valid strike, premium and quantity')
    }
    const intrinsic = leg.optionType === 'CE'
      ? Math.max(underlyingPricePaise - leg.strikePricePaise, 0)
      : Math.max(leg.strikePricePaise - underlyingPricePaise, 0)
    const perUnit = leg.side === 'long'
      ? intrinsic - leg.premiumPaise
      : leg.premiumPaise - intrinsic
    return total + perUnit * leg.quantity
  }, 0)
}

export function buildStrategyPayoffCurve(
  legs: StrategyLeg[],
  centerPricePaise: number,
  rangeFraction = 0.25,
  steps = 40,
): StrategyPayoffPoint[] {
  if (!Number.isSafeInteger(centerPricePaise) || centerPricePaise <= 0) {
    throw new Error('Center price must be a positive safe integer')
  }
  if (!Number.isFinite(rangeFraction) || rangeFraction <= 0 || rangeFraction > 1) {
    throw new Error('Range fraction must be greater than 0 and at most 1')
  }
  if (!Number.isSafeInteger(steps) || steps < 2 || steps > 200) {
    throw new Error('Payoff curve steps must be between 2 and 200')
  }
  const low = Math.max(0, Math.round(centerPricePaise * (1 - rangeFraction)))
  const high = Math.round(centerPricePaise * (1 + rangeFraction))
  return Array.from({ length: steps + 1 }, (_, index) => {
    const underlyingPricePaise = Math.round(low + ((high - low) * index) / steps)
    return {
      underlyingPricePaise,
      pnlPaise: calculateStrategyPayoff(legs, underlyingPricePaise),
    }
  })
}

export interface StrategyTemplate {
  id: 'long-call' | 'long-put' | 'bull-call-spread' | 'bear-put-spread' | 'straddle' | 'strangle'
  label: string
  description: string
}

export const OPTION_STRATEGIES: readonly StrategyTemplate[] = [
  { id: 'long-call', label: 'Long call', description: 'Bullish view with limited premium risk.' },
  { id: 'long-put', label: 'Long put', description: 'Bearish view with limited premium risk.' },
  { id: 'bull-call-spread', label: 'Bull call spread', description: 'Debit spread with capped upside.' },
  { id: 'bear-put-spread', label: 'Bear put spread', description: 'Debit spread with capped downside profit.' },
  { id: 'straddle', label: 'Long straddle', description: 'Long call and put at the same strike.' },
  { id: 'strangle', label: 'Long strangle', description: 'Long out-of-the-money call and put.' },
]
