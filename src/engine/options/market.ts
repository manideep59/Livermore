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
  /** Theoretical fair-value reference rounded to the ₹0.05 option tick. */
  premiumPaise: number
  /** Mid/mark price; retained separately from executable bid and ask. */
  midPricePaise: number
  /** Best simulated buyer price. Null when the contract is expired. */
  bidPricePaise: number | null
  /** Best simulated seller price. Null when the contract is expired. */
  askPricePaise: number | null
  /** Executable ask minus bid, in paise. Null when expired. */
  spreadPaise: number | null
}

const MINUTES_PER_CALENDAR_YEAR = 365 * 24 * 60
const OPTION_TICK_PAISE = 5

function roundToTick(value: number): number {
  return Math.max(OPTION_TICK_PAISE, Math.round(value / OPTION_TICK_PAISE) * OPTION_TICK_PAISE)
}

/**
 * Deterministic spread model. Wider spreads reflect higher volatility,
 * distance from ATM and very short-dated contracts. This is a simulation
 * model, not a representation of live exchange order-book depth.
 */
function buildExecutablePrices(input: {
  midPricePaise: number
  underlyingPricePaise: number
  strikePricePaise: number
  annualizedVolatility: number
  timeToExpiryYears: number
}): { bidPricePaise: number; askPricePaise: number; spreadPaise: number } {
  const moneynessDistance = Math.abs(Math.log(input.underlyingPricePaise / input.strikePricePaise))
  const moneynessTicks = Math.min(4, Math.floor(moneynessDistance * 10))
  const volatilityTicks = Math.min(8, Math.ceil(input.annualizedVolatility * 4))
  const expiryTicks = input.timeToExpiryYears <= 1 / (365 * 24) ? 2 : 0
  const spreadTicks = Math.max(1, 1 + volatilityTicks + moneynessTicks + expiryTicks)
  const halfSpread = spreadTicks * OPTION_TICK_PAISE / 2
  const bidPricePaise = Math.max(OPTION_TICK_PAISE, Math.floor((input.midPricePaise - halfSpread) / OPTION_TICK_PAISE) * OPTION_TICK_PAISE)
  const askPricePaise = Math.max(bidPricePaise + OPTION_TICK_PAISE, Math.ceil((input.midPricePaise + halfSpread) / OPTION_TICK_PAISE) * OPTION_TICK_PAISE)
  return { bidPricePaise, askPricePaise, spreadPaise: askPricePaise - bidPricePaise }
}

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

  const premiumPaise = expired
    ? Math.max(0, Math.round(valuation.theoretical.theoreticalPricePaise))
    : roundToTick(valuation.theoretical.theoreticalPricePaise)
  const executable = expired ? null : buildExecutablePrices({
    midPricePaise: premiumPaise,
    underlyingPricePaise: conditions.underlyingPricePaise,
    strikePricePaise: contract.strikePricePaise,
    annualizedVolatility: conditions.annualizedVolatility,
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
    premiumPaise,
    midPricePaise: premiumPaise,
    bidPricePaise: executable?.bidPricePaise ?? null,
    askPricePaise: executable?.askPricePaise ?? null,
    spreadPaise: executable?.spreadPaise ?? null,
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
