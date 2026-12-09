import {
  standardNormalCdf,
  standardNormalPdf,
} from './pricing'
import type { BlackScholesInput } from './pricing'

export interface OptionGreeks {
  /** Call delta is in [0, 1]; put delta is in [-1, 0]. */
  delta: number
  /** Change in delta per one paise change in underlying price. */
  gamma: number
  /** Annual theta in paise per year. */
  thetaPerYearPaise: number
  /** Calendar-day theta in paise per day (annual theta / 365). */
  thetaPerDayPaise: number
  /** Vega for a 1 percentage-point volatility increase, in paise. */
  vegaPerVolatilityPointPaise: number
  /** Rho for a 1 percentage-point rate increase, in paise. */
  rhoPerRatePointPaise: number
}

function validateGreeksInput(input: BlackScholesInput): void {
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
 * Calculates the standard Black-Scholes Greeks for a European option.
 *
 * Assumptions match pricing.ts: no dividends and continuously compounded
 * risk-free rate. Vega and rho are reported per 1 percentage-point change.
 * At expiry, a finite convention is used for delta and the other Greeks are
 * set to zero because the smooth pre-expiry sensitivities no longer apply.
 */
export function calculateOptionGreeks(input: BlackScholesInput): OptionGreeks {
  validateGreeksInput(input)

  const {
    optionType,
    spotPricePaise: spot,
    strikePricePaise: strike,
    volatility,
    riskFreeRate,
    timeToExpiryYears: time,
  } = input

  if (time === 0) {
    const atTheMoney = spot === strike
    const inTheMoney = optionType === 'CE' ? spot > strike : strike > spot

    return {
      delta: atTheMoney
        ? optionType === 'CE' ? 0.5 : -0.5
        : inTheMoney
          ? optionType === 'CE' ? 1 : -1
          : 0,
      gamma: 0,
      thetaPerYearPaise: 0,
      thetaPerDayPaise: 0,
      vegaPerVolatilityPointPaise: 0,
      rhoPerRatePointPaise: 0,
    }
  }

  const sqrtTime = Math.sqrt(time)
  const d1 =
    (Math.log(spot / strike) +
      (riskFreeRate + 0.5 * volatility * volatility) * time) /
    (volatility * sqrtTime)
  const d2 = d1 - volatility * sqrtTime
  const pdfD1 = standardNormalPdf(d1)
  const discountedStrike = strike * Math.exp(-riskFreeRate * time)

  const delta =
    optionType === 'CE'
      ? standardNormalCdf(d1)
      : standardNormalCdf(d1) - 1

  const gamma = pdfD1 / (spot * volatility * sqrtTime)

  const commonTheta = -(spot * pdfD1 * volatility) / (2 * sqrtTime)
  const thetaPerYearPaise =
    optionType === 'CE'
      ? commonTheta - riskFreeRate * discountedStrike * standardNormalCdf(d2)
      : commonTheta + riskFreeRate * discountedStrike * standardNormalCdf(-d2)

  const vegaPerVolatilityPointPaise =
    (spot * pdfD1 * sqrtTime) / 100

  const rhoPerRatePointPaise =
    optionType === 'CE'
      ? (strike * time * Math.exp(-riskFreeRate * time) * standardNormalCdf(d2)) / 100
      : (-strike * time * Math.exp(-riskFreeRate * time) * standardNormalCdf(-d2)) / 100

  return {
    delta,
    gamma,
    thetaPerYearPaise,
    thetaPerDayPaise: thetaPerYearPaise / 365,
    vegaPerVolatilityPointPaise,
    rhoPerRatePointPaise,
  }
}
