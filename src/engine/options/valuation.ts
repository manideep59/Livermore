import { calculateOptionGreeks } from './greeks'
import type { OptionGreeks } from './greeks'
import { calculateImpliedVolatility } from './impliedVolatility'
import type { ImpliedVolatilityResult } from './impliedVolatility'
import { calculateBlackScholes } from './pricing'
import type {
  BlackScholesInput,
  BlackScholesResult,
} from './pricing'

export interface OptionValuationInput extends BlackScholesInput {
  /** Optional observed premium, in paise, used to calculate implied volatility. */
  marketPricePaise?: number
}

export interface OptionValuation {
  theoretical: BlackScholesResult
  greeks: OptionGreeks
  /** Present only when a market premium is supplied. */
  impliedVolatility?: ImpliedVolatilityResult
  /** Theoretical premium minus observed premium, in paise. */
  marketPriceDifferencePaise?: number
}

/**
 * Produces a consolidated option valuation using the same inputs and model
 * assumptions for theoretical price, Greeks and (when market price is given)
 * implied volatility.
 */
export function valueOption(input: OptionValuationInput): OptionValuation {
  const theoretical = calculateBlackScholes(input)
  const greeks = calculateOptionGreeks(input)

  if (input.marketPricePaise === undefined) {
    return { theoretical, greeks }
  }

  const impliedVolatility = calculateImpliedVolatility({
    optionType: input.optionType,
    spotPricePaise: input.spotPricePaise,
    strikePricePaise: input.strikePricePaise,
    marketPricePaise: input.marketPricePaise,
    riskFreeRate: input.riskFreeRate,
    timeToExpiryYears: input.timeToExpiryYears,
  })

  return {
    theoretical,
    greeks,
    impliedVolatility,
    marketPriceDifferencePaise: theoretical.theoreticalPricePaise - input.marketPricePaise,
  }
}
