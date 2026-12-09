import {
  MARKET_CLOSE,
  MINUTES_PER_DAY,
  type Tick,
  tickToParts,
  isTradingDay,
} from '../clock'

export type OptionType = 'CE' | 'PE'

/**
 * A single listed option contract.
 *
 * Prices are stored in paise as integers. `lotSize` is the number of
 * underlying units represented by one exchange lot.
 */
export interface OptionContract {
  id: string
  underlyingStockId: number
  optionType: OptionType
  strikePricePaise: number
  expiryDayIndex: number
  lotSize: number
}

export interface NewOptionContract {
  underlyingStockId: number
  optionType: OptionType
  strikePricePaise: number
  expiryDayIndex: number
  lotSize: number
}

export interface OptionContractValidationContext {
  calendarSeed: number
  nowTick: Tick
}

/** The simulated expiry instant is the expiry day's 15:30 IST market close. */
export function getOptionExpiryTick(contract: Pick<OptionContract, 'expiryDayIndex'>): Tick {
  return contract.expiryDayIndex * MINUTES_PER_DAY + MARKET_CLOSE
}

/** An option expires at market close on its expiry date. */
export function isOptionExpired(
  contract: Pick<OptionContract, 'expiryDayIndex'>,
  atTick: Tick,
): boolean {
  return atTick >= getOptionExpiryTick(contract)
}

/** Convert a number of lots into the underlying-unit quantity. */
export function getOptionQuantity(lots: number, lotSize: number): number {
  if (!Number.isSafeInteger(lots) || lots <= 0) {
    throw new Error('Lots must be a positive safe integer')
  }
  if (!Number.isSafeInteger(lotSize) || lotSize <= 0) {
    throw new Error('Lot size must be a positive safe integer')
  }

  const quantity = lots * lotSize
  if (!Number.isSafeInteger(quantity)) {
    throw new Error('Contract quantity exceeds the safe integer range')
  }
  return quantity
}

/** Stable identity for a contract's underlying, expiry, strike and CE/PE side. */
export function makeOptionContractId(input: NewOptionContract): string {
  return [
    `STK${input.underlyingStockId}`,
    `EXP${input.expiryDayIndex}`,
    `K${input.strikePricePaise}`,
    input.optionType,
  ].join('-')
}

export function validateOptionContract(
  contract: OptionContract,
  context: OptionContractValidationContext,
): string[] {
  const errors: string[] = []

  if (!Number.isSafeInteger(contract.underlyingStockId) || contract.underlyingStockId < 0) {
    errors.push('Underlying stock ID must be a non-negative safe integer')
  }

  if (contract.optionType !== 'CE' && contract.optionType !== 'PE') {
    errors.push('Option type must be CE or PE')
  }

  if (!Number.isSafeInteger(contract.strikePricePaise) || contract.strikePricePaise <= 0) {
    errors.push('Strike price must be a positive safe integer in paise')
  }

  if (!Number.isSafeInteger(contract.expiryDayIndex)) {
    errors.push('Expiry day index must be a safe integer')
  } else {
    if (!isTradingDay(contract.expiryDayIndex, context.calendarSeed)) {
      errors.push('Expiry date must be a trading day')
    }

    const currentDayIndex = tickToParts(context.nowTick).dayIndex
    if (contract.expiryDayIndex < currentDayIndex) {
      errors.push('Expiry date cannot be in the past')
    } else if (
      contract.expiryDayIndex === currentDayIndex &&
      isOptionExpired(contract, context.nowTick)
    ) {
      errors.push('Contract has already expired')
    }
  }

  if (!Number.isSafeInteger(contract.lotSize) || contract.lotSize <= 0) {
    errors.push('Lot size must be a positive safe integer')
  }

  if (typeof contract.id !== 'string' || contract.id.length === 0) {
    errors.push('Contract ID must be a non-empty string')
  } else if (
    Number.isSafeInteger(contract.underlyingStockId) &&
    Number.isSafeInteger(contract.expiryDayIndex) &&
    Number.isSafeInteger(contract.strikePricePaise) &&
    (contract.optionType === 'CE' || contract.optionType === 'PE')
  ) {
    const expectedId = makeOptionContractId(contract)
    if (contract.id !== expectedId) {
      errors.push('Contract ID does not match its contract details')
    }
  }

  return errors
}

/** Create a validated contract. Invalid contract details throw an Error. */
export function createOptionContract(
  input: NewOptionContract,
  context: OptionContractValidationContext,
): OptionContract {
  const contract: OptionContract = {
    ...input,
    id: makeOptionContractId(input),
  }

  const errors = validateOptionContract(contract, context)
  if (errors.length > 0) {
    throw new Error(`Invalid option contract: ${errors.join('; ')}`)
  }

  return contract
}
