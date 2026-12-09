import { getOptionExpiryTick, isOptionExpired } from './contracts'
import type { OptionContract } from './contracts'
import type { Tick } from '../clock'
import { valueOption } from './valuation'
import type { OptionValuation } from './valuation'

export interface OptionMarketConditions {
  /** Current underlying price in paise. */
  underlyingPricePaise: number
  /** Annualized volatility as a decimal, e.g. 0.25 means 25%. */
  annualizedVolatility: number
  /** Continuously compounded annual risk-free rate as a decimal. */
  riskFreeRate: number
}

export interface OptionMarketQuote {
  contractId: string
  underlyingStockId: number
  optionType: 'CE' | 'PE'
  strikePricePaise: number
  expiryTick: Tick
  observedAtTick: Tick
  underlyingPricePaise: number
  timeToExpiryYears: number
  status: 'active' | 'expired'
  valuation: OptionValuation
}

const MINUTES_PER_CALENDAR_YEAR = 365 * 24 * 60

function validateMarketConditions(conditions: OptionMarketConditions): void {
  if (
    !Number.isSafeInteger(conditions.underlyingPricePaise) ||
    conditions.underlyingPricePaise <= 0
  ) {
    throw new Error('Underlying price must be a positive safe integer in paise')
  }
  if (
    !Number.isFinite(conditions.annualizedVolatility) ||
    conditions.annualizedVolatility <= 0
  ) {
    throw new Error('Annualized volatility must be positive and finite')
  }
  if (!Number.isFinite(conditions.riskFreeRate) || conditions.riskFreeRate < 0) {
    throw new Error('Risk-free rate must be non-negative and finite')
  }
}

/**
 * Reprices one option contract for the current simulation tick.
 *
 * Time to expiry is measured in calendar minutes, not trading minutes.
 * At or after expiry the valuation becomes intrinsic value (T = 0) and the
 * quote status is marked expired. The caller remains responsible for
 * settlement and removing expired contracts from the active chain.
 */
export function priceOptionContract(
  contract: OptionContract,
  conditions: OptionMarketConditions,
  nowTick: Tick,
): OptionMarketQuote {
  validateMarketConditions(conditions)

  if (!Number.isSafeInteger(nowTick)) {
    throw new Error('Current simulation tick must be a safe integer')
  }

  const expiryTick = getOptionExpiryTick(contract)
  const expired = isOptionExpired(contract, nowTick)
  const remainingMinutes = Math.max(0, expiryTick - nowTick)
  const timeToExpiryYears = remainingMinutes / MINUTES_PER_CALENDAR_YEAR

  const valuation = valueOption({
    optionType: contract.optionType,
    spotPricePaise: conditions.underlyingPricePaise,
    strikePricePaise: contract.strikePricePaise,
    volatility: conditions.annualizedVolatility,
    riskFreeRate: conditions.riskFreeRate,
    timeToExpiryYears,
  })

  return {
    contractId: contract.id,
    underlyingStockId: contract.underlyingStockId,
    optionType: contract.optionType,
    strikePricePaise: contract.strikePricePaise,
    expiryTick,
    observedAtTick: nowTick,
    underlyingPricePaise: conditions.underlyingPricePaise,
    timeToExpiryYears,
    status: expired ? 'expired' : 'active',
    valuation,
  }
}

/** Reprices every contract in a chain using the same underlying conditions. */
export function priceOptionContracts(
  contracts: OptionContract[],
  conditions: OptionMarketConditions,
  nowTick: Tick,
): OptionMarketQuote[] {
  return contracts.map((contract) => priceOptionContract(contract, conditions, nowTick))
}
