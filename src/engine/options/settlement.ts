import {
  getOptionExpiryTick,
  isOptionExpired,
} from './contracts'
import type { OptionContract } from './contracts'
import type { Tick } from '../clock'

export type OptionSettlementStyle = 'cash' | 'physical'
export type OptionPositionSide = 'long' | 'short'
export type OptionMoneyness = 'ITM' | 'ATM' | 'OTM'

export interface ExpiringOptionPosition {
  contract: OptionContract
  side: OptionPositionSide
  /** Number of exchange lots held. */
  lots: number
}

export interface OptionSettlementInput {
  position: ExpiringOptionPosition
  /** Underlying closing price at expiry, in paise. */
  settlementPricePaise: number
  settlementStyle: OptionSettlementStyle
  atTick: Tick
}

export interface OptionSettlementResult {
  contractId: string
  underlyingStockId: number
  optionType: 'CE' | 'PE'
  side: OptionPositionSide
  lots: number
  quantity: number
  settlementStyle: OptionSettlementStyle
  settlementPricePaise: number
  strikePricePaise: number
  moneyness: OptionMoneyness
  intrinsicValuePerUnitPaise: number
  /** Positive means cash credited to the position holder; negative means debited. */
  cashFlowPaise: number
  /** Positive means the holder receives underlying units; negative means delivers units. */
  underlyingUnitsChange: number
  exercised: boolean
  settledAtTick: Tick
}

export function getOptionMoneyness(
  optionType: 'CE' | 'PE',
  spotPricePaise: number,
  strikePricePaise: number,
): OptionMoneyness {
  if (spotPricePaise === strikePricePaise) return 'ATM'

  const isInTheMoney =
    optionType === 'CE'
      ? spotPricePaise > strikePricePaise
      : spotPricePaise < strikePricePaise

  return isInTheMoney ? 'ITM' : 'OTM'
}

/**
 * Calculates expiry settlement for one long or short option position.
 *
 * Cash settlement transfers intrinsic value in cash.
 * Physical settlement exchanges the underlying at the strike price:
 * - Long CE buys; short CE delivers.
 * - Long PE delivers; short PE buys.
 *
 * This is a deterministic settlement calculation only. Wallet, inventory,
 * margin, fees and forced-liquidation integration are handled by later layers.
 */
export function settleOptionPosition(
  input: OptionSettlementInput,
): OptionSettlementResult {
  const { position, settlementPricePaise, settlementStyle, atTick } = input
  const { contract, side, lots } = position

  if (!Number.isSafeInteger(settlementPricePaise) || settlementPricePaise <= 0) {
    throw new Error('Settlement price must be a positive safe integer in paise')
  }
  if (side !== 'long' && side !== 'short') {
    throw new Error('Position side must be long or short')
  }
  if (!Number.isSafeInteger(lots) || lots <= 0) {
    throw new Error('Lots must be a positive safe integer')
  }
  if (settlementStyle !== 'cash' && settlementStyle !== 'physical') {
    throw new Error('Settlement style must be cash or physical')
  }
  if (!Number.isSafeInteger(atTick)) {
    throw new Error('Settlement tick must be a safe integer')
  }
  if (!isOptionExpired(contract, atTick)) {
    throw new Error('Option contract has not reached expiry')
  }
  if (atTick < getOptionExpiryTick(contract)) {
    throw new Error('Option contract cannot be settled before expiry market close')
  }

  const quantity = lots * contract.lotSize
  if (!Number.isSafeInteger(quantity)) {
    throw new Error('Settlement quantity exceeds the safe integer range')
  }

  const moneyness = getOptionMoneyness(
    contract.optionType,
    settlementPricePaise,
    contract.strikePricePaise,
  )
  const intrinsicValuePerUnitPaise =
    contract.optionType === 'CE'
      ? Math.max(settlementPricePaise - contract.strikePricePaise, 0)
      : Math.max(contract.strikePricePaise - settlementPricePaise, 0)

  const sign = side === 'long' ? 1 : -1
  const exercised = moneyness === 'ITM'

  let cashFlowPaise = 0
  let underlyingUnitsChange = 0

  if (exercised && settlementStyle === 'cash') {
    cashFlowPaise = sign * intrinsicValuePerUnitPaise * quantity
  }

  if (exercised && settlementStyle === 'physical') {
    const deliveryDirection =
      contract.optionType === 'CE'
        ? 1 // Long call receives underlying.
        : -1 // Long put delivers underlying.
    underlyingUnitsChange = sign * deliveryDirection * quantity
    cashFlowPaise =
      -underlyingUnitsChange * contract.strikePricePaise
  }

  if (!Number.isSafeInteger(cashFlowPaise)) {
    throw new Error('Settlement cash flow exceeds the safe integer range')
  }
  if (!Number.isSafeInteger(underlyingUnitsChange)) {
    throw new Error('Settlement underlying quantity exceeds the safe integer range')
  }

  return {
    contractId: contract.id,
    underlyingStockId: contract.underlyingStockId,
    optionType: contract.optionType,
    side,
    lots,
    quantity,
    settlementStyle,
    settlementPricePaise,
    strikePricePaise: contract.strikePricePaise,
    moneyness,
    intrinsicValuePerUnitPaise,
    cashFlowPaise,
    underlyingUnitsChange,
    exercised,
    settledAtTick: atTick,
  }
}
