import { createOptionContract } from './contracts'
import type {
  NewOptionContract,
  OptionContract,
  OptionContractValidationContext,
} from './contracts'
import type { OptionExpiry } from './expiry'

export interface GenerateOptionChainInput extends OptionContractValidationContext {
  underlyingStockId: number
  /** Current underlying price, in paise. */
  underlyingPricePaise: number
  /** Distance between adjacent strikes, in paise. */
  strikeStepPaise: number
  /** Number of strike intervals to generate on each side of ATM. */
  strikesEachSide: number
  /** Lot size for this underlying and expiry series. */
  lotSize: number
  expiries: OptionExpiry[]
}

export interface OptionChain {
  underlyingStockId: number
  underlyingPricePaise: number
  atmStrikePricePaise: number
  strikePricesPaise: number[]
  expiries: OptionExpiry[]
  contracts: OptionContract[]
}

/**
 * Generates CE and PE contracts for each positive strike around the nearest
 * strike-grid ATM. Expiries are sorted chronologically and each strike emits
 * CE before PE.
 */
export function generateOptionChain(input: GenerateOptionChainInput): OptionChain {
  if (!Number.isSafeInteger(input.underlyingStockId) || input.underlyingStockId < 0) {
    throw new Error('Underlying stock ID must be a non-negative safe integer')
  }
  if (!Number.isSafeInteger(input.underlyingPricePaise) || input.underlyingPricePaise <= 0) {
    throw new Error('Underlying price must be a positive safe integer in paise')
  }
  if (!Number.isSafeInteger(input.strikeStepPaise) || input.strikeStepPaise <= 0) {
    throw new Error('Strike step must be a positive safe integer in paise')
  }
  if (!Number.isSafeInteger(input.strikesEachSide) || input.strikesEachSide < 0) {
    throw new Error('Strikes each side must be a non-negative safe integer')
  }
  if (!Number.isSafeInteger(input.lotSize) || input.lotSize <= 0) {
    throw new Error('Lot size must be a positive safe integer')
  }
  if (!Array.isArray(input.expiries) || input.expiries.length === 0) {
    throw new Error('At least one option expiry is required')
  }

  const sortedExpiries = [...input.expiries].sort((a, b) => a.dayIndex - b.dayIndex)
  const seenExpiryDays = new Set<number>()

  for (const expiry of sortedExpiries) {
    if (!Number.isSafeInteger(expiry.dayIndex)) {
      throw new Error('Expiry day index must be a safe integer')
    }
    if (seenExpiryDays.has(expiry.dayIndex)) {
      throw new Error('Option chain cannot contain duplicate expiry dates')
    }
    seenExpiryDays.add(expiry.dayIndex)
  }

  const atmStrikePricePaise =
    Math.round(input.underlyingPricePaise / input.strikeStepPaise) *
    input.strikeStepPaise

  const strikePricesPaise: number[] = []
  for (let offset = -input.strikesEachSide; offset <= input.strikesEachSide; offset += 1) {
    const strike = atmStrikePricePaise + offset * input.strikeStepPaise
    if (strike > 0 && Number.isSafeInteger(strike)) {
      strikePricesPaise.push(strike)
    }
  }

  if (strikePricesPaise.length === 0) {
    throw new Error('No positive strike prices could be generated')
  }

  const contracts: OptionContract[] = []
  for (const expiry of sortedExpiries) {
    for (const strikePricePaise of strikePricesPaise) {
      const common: Omit<NewOptionContract, 'optionType'> = {
        underlyingStockId: input.underlyingStockId,
        strikePricePaise,
        expiryDayIndex: expiry.dayIndex,
        lotSize: input.lotSize,
      }

      contracts.push(
        createOptionContract(
          { ...common, optionType: 'CE' },
          { calendarSeed: input.calendarSeed, nowTick: input.nowTick },
        ),
      )
      contracts.push(
        createOptionContract(
          { ...common, optionType: 'PE' },
          { calendarSeed: input.calendarSeed, nowTick: input.nowTick },
        ),
      )
    }
  }

  return {
    underlyingStockId: input.underlyingStockId,
    underlyingPricePaise: input.underlyingPricePaise,
    atmStrikePricePaise,
    strikePricesPaise,
    expiries: sortedExpiries,
    contracts,
  }
}

/** Returns all contracts for a selected expiry from a generated chain. */
export function getContractsForExpiry(
  chain: OptionChain,
  expiryDayIndex: number,
): OptionContract[] {
  return chain.contracts.filter((contract) => contract.expiryDayIndex === expiryDayIndex)
}

/** Returns CE/PE contracts for a selected strike and expiry. */
export function getStrikePair(
  chain: OptionChain,
  strikePricePaise: number,
  expiryDayIndex: number,
): { call: OptionContract | undefined; put: OptionContract | undefined } {
  const matching = chain.contracts.filter(
    (contract) =>
      contract.strikePricePaise === strikePricePaise &&
      contract.expiryDayIndex === expiryDayIndex,
  )

  return {
    call: matching.find((contract) => contract.optionType === 'CE'),
    put: matching.find((contract) => contract.optionType === 'PE'),
  }
}
