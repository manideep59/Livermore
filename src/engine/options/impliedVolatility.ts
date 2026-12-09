import { calculateBlackScholes } from './pricing'
import type { OptionType } from './contracts'

export interface ImpliedVolatilityInput {
  optionType: OptionType
  /** Current underlying price in paise. */
  spotPricePaise: number
  /** Contract strike price in paise. */
  strikePricePaise: number
  /** Observed option premium in paise. */
  marketPricePaise: number
  /** Continuously compounded annual risk-free rate as a decimal. */
  riskFreeRate: number
  /** Time remaining until expiry, expressed in years. */
  timeToExpiryYears: number
  /** Lower volatility search bound. Defaults to 0.0001 (0.01%). */
  minVolatility?: number
  /** Upper volatility search bound. Defaults to 5 (500%). */
  maxVolatility?: number
  /** Absolute premium error tolerance in paise. Defaults to 0.01. */
  priceTolerancePaise?: number
  /** Maximum bisection iterations. Defaults to 100. */
  maxIterations?: number
}

export interface ImpliedVolatilityResult {
  /** Annualized volatility as a decimal: 0.25 means 25%. */
  impliedVolatility: number
  modelPricePaise: number
  marketPricePaise: number
  priceErrorPaise: number
  iterations: number
}

function validateInput(input: ImpliedVolatilityInput): Required<
  Pick<
    ImpliedVolatilityInput,
    'minVolatility' | 'maxVolatility' | 'priceTolerancePaise' | 'maxIterations'
  >
> {
  if (input.optionType !== 'CE' && input.optionType !== 'PE') {
    throw new Error('Option type must be CE or PE')
  }
  if (!Number.isFinite(input.spotPricePaise) || input.spotPricePaise <= 0) {
    throw new Error('Spot price must be positive and finite')
  }
  if (!Number.isFinite(input.strikePricePaise) || input.strikePricePaise <= 0) {
    throw new Error('Strike price must be positive and finite')
  }
  if (!Number.isFinite(input.marketPricePaise) || input.marketPricePaise < 0) {
    throw new Error('Market option price must be non-negative and finite')
  }
  if (!Number.isFinite(input.riskFreeRate) || input.riskFreeRate < 0) {
    throw new Error('Risk-free rate must be non-negative and finite')
  }
  if (!Number.isFinite(input.timeToExpiryYears) || input.timeToExpiryYears <= 0) {
    throw new Error('Time to expiry must be positive to calculate implied volatility')
  }

  const minVolatility = input.minVolatility ?? 0.0001
  const maxVolatility = input.maxVolatility ?? 5
  const priceTolerancePaise = input.priceTolerancePaise ?? 0.01
  const maxIterations = input.maxIterations ?? 100

  if (!Number.isFinite(minVolatility) || minVolatility <= 0) {
    throw new Error('Minimum volatility must be positive and finite')
  }
  if (!Number.isFinite(maxVolatility) || maxVolatility <= minVolatility) {
    throw new Error('Maximum volatility must be finite and greater than minimum volatility')
  }
  if (!Number.isFinite(priceTolerancePaise) || priceTolerancePaise <= 0) {
    throw new Error('Price tolerance must be positive and finite')
  }
  if (!Number.isSafeInteger(maxIterations) || maxIterations <= 0) {
    throw new Error('Maximum iterations must be a positive safe integer')
  }

  return { minVolatility, maxVolatility, priceTolerancePaise, maxIterations }
}

/**
 * Solves Black-Scholes implied volatility with bisection.
 *
 * Bisection is slower than Newton-Raphson but remains stable when Vega is
 * small, including deep in-the-money and deep out-of-the-money contracts.
 * The model assumptions are inherited from pricing.ts: European exercise,
 * no dividends and continuously compounded risk-free rates.
 */
export function calculateImpliedVolatility(
  input: ImpliedVolatilityInput,
): ImpliedVolatilityResult {
  const options = validateInput(input)

  const priceAt = (volatility: number) =>
    calculateBlackScholes({
      optionType: input.optionType,
      spotPricePaise: input.spotPricePaise,
      strikePricePaise: input.strikePricePaise,
      volatility,
      riskFreeRate: input.riskFreeRate,
      timeToExpiryYears: input.timeToExpiryYears,
    }).theoreticalPricePaise

  const lowerPrice = priceAt(options.minVolatility)
  const upperPrice = priceAt(options.maxVolatility)

  if (input.marketPricePaise < lowerPrice - options.priceTolerancePaise) {
    throw new Error('Market option price is below the supported Black-Scholes price range')
  }
  if (input.marketPricePaise > upperPrice + options.priceTolerancePaise) {
    throw new Error('Market option price is above the supported Black-Scholes price range')
  }

  let low = options.minVolatility
  let high = options.maxVolatility
  let volatility = (low + high) / 2
  let modelPrice = priceAt(volatility)
  let iterations = 0

  while (
    iterations < options.maxIterations &&
    Math.abs(modelPrice - input.marketPricePaise) > options.priceTolerancePaise
  ) {
    iterations += 1

    if (modelPrice < input.marketPricePaise) {
      low = volatility
    } else {
      high = volatility
    }

    volatility = (low + high) / 2
    modelPrice = priceAt(volatility)
  }

  const priceErrorPaise = modelPrice - input.marketPricePaise

  if (Math.abs(priceErrorPaise) > options.priceTolerancePaise) {
    throw new Error(
      `Implied volatility did not converge within ${options.maxIterations} iterations`,
    )
  }

  return {
    impliedVolatility: volatility,
    modelPricePaise: modelPrice,
    marketPricePaise: input.marketPricePaise,
    priceErrorPaise,
    iterations,
  }
}
