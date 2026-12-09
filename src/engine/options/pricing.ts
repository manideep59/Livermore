import type { OptionType } from './contracts'

export interface BlackScholesInput {
  optionType: OptionType
  /** Current underlying price in paise. */
  spotPricePaise: number
  /** Contract strike price in paise. */
  strikePricePaise: number
  /** Annualized volatility as a decimal: 0.20 means 20%. */
  volatility: number
  /** Continuously compounded annual risk-free rate as a decimal. */
  riskFreeRate: number
  /** Time remaining until expiry, expressed in years. */
  timeToExpiryYears: number
}

export interface BlackScholesResult {
  optionType: OptionType
  /** Theoretical option premium in paise. May be fractional before exchange tick rounding. */
  theoreticalPricePaise: number
  d1: number
  d2: number
}

/** Standard normal probability density function. */
export function standardNormalPdf(value: number): number {
  return Math.exp(-0.5 * value * value) / Math.sqrt(2 * Math.PI)
}

/**
 * Standard normal cumulative distribution function.
 * Uses the Abramowitz-Stegun 7.1.26 approximation.
 */
export function standardNormalCdf(value: number): number {
  const sign = value < 0 ? -1 : 1
  const x = Math.abs(value)
  const t = 1 / (1 + 0.2316419 * x)
  const polynomial =
    t *
    (0.319381530 +
      t *
        (-0.356563782 +
          t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  const upperTail = standardNormalPdf(x) * polynomial
  return sign === 1 ? 1 - upperTail : upperTail
}

function validateInput(input: BlackScholesInput): void {
  if (input.optionType !== 'CE' && input.optionType !== 'PE') {
    throw new Error('Option type must be CE or PE')
  }
  if (!Number.isFinite(input.spotPricePaise) || input.spotPricePaise <= 0) {
    throw new Error('Spot price must be positive and finite')
  }
  if (!Number.isFinite(input.strikePricePaise) || input.strikePricePaise <= 0) {
    throw new Error('Strike price must be positive and finite')
  }
  if (!Number.isFinite(input.volatility) || input.volatility <= 0) {
    throw new Error('Volatility must be positive and finite')
  }
  if (!Number.isFinite(input.riskFreeRate) || input.riskFreeRate < 0) {
    throw new Error('Risk-free rate must be non-negative and finite')
  }
  if (!Number.isFinite(input.timeToExpiryYears) || input.timeToExpiryYears < 0) {
    throw new Error('Time to expiry must be non-negative and finite')
  }
}

/**
 * Calculates a European option's theoretical premium using Black-Scholes.
 * This model assumes no dividends and continuously compounded rates.
 */
export function calculateBlackScholes(input: BlackScholesInput): BlackScholesResult {
  validateInput(input)

  const {
    optionType,
    spotPricePaise: spot,
    strikePricePaise: strike,
    volatility,
    riskFreeRate,
    timeToExpiryYears,
  } = input

  // At expiry, an option is worth its intrinsic value.
  if (timeToExpiryYears === 0) {
    return {
      optionType,
      theoreticalPricePaise:
        optionType === 'CE' ? Math.max(spot - strike, 0) : Math.max(strike - spot, 0),
      d1: Number.POSITIVE_INFINITY,
      d2: Number.POSITIVE_INFINITY,
    }
  }

  const sqrtTime = Math.sqrt(timeToExpiryYears)
  const d1 =
    (Math.log(spot / strike) +
      (riskFreeRate + 0.5 * volatility * volatility) * timeToExpiryYears) /
    (volatility * sqrtTime)
  const d2 = d1 - volatility * sqrtTime
  const discountedStrike = strike * Math.exp(-riskFreeRate * timeToExpiryYears)

  const theoreticalPricePaise =
    optionType === 'CE'
      ? spot * standardNormalCdf(d1) - discountedStrike * standardNormalCdf(d2)
      : discountedStrike * standardNormalCdf(-d2) - spot * standardNormalCdf(-d1)

  return {
    optionType,
    theoreticalPricePaise: Math.max(0, theoreticalPricePaise),
    d1,
    d2,
  }
}

/** Convenience helper to calculate call and put premiums for one strike. */
export function calculateCallPutPrices(
  input: Omit<BlackScholesInput, 'optionType'>,
): { call: BlackScholesResult; put: BlackScholesResult } {
  return {
    call: calculateBlackScholes({ ...input, optionType: 'CE' }),
    put: calculateBlackScholes({ ...input, optionType: 'PE' }),
  }
}
