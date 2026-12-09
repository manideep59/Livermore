/**
 * Livermore option-position expiry integration.
 *
 * This module extends the existing stock TradingAccount without changing its
 * stock-order execution flow. Option opening premiums, margin and option order
 * matching are deliberately outside this expiry-settlement layer.
 */

import type { Tick } from '../clock'
import {
  getOptionExpiryTick,
} from '../options/contracts'
import {
  settleOptionPosition,
  type ExpiringOptionPosition,
  type OptionSettlementResult,
  type OptionSettlementStyle,
} from '../options/settlement'
import {
  createTradingAccount,
  type TradingAccount,
} from './execution'
import {
  applyTradeFill,
  type Portfolio,
} from './portfolio'
import {
  getAvailableCash,
  releaseReservedCash,
  type Wallet,
} from './wallet'

export interface OptionAccountPosition extends ExpiringOptionPosition {
  /** Unique identity for this held position, independent of the contract ID. */
  positionId: string
  /** Weighted-average entry premium per underlying unit, in paise. */
  averageEntryPremiumPaise?: number
  /** Short-option margin currently reserved in the wallet, in paise. */
  marginReservedPaise?: number
  status: 'open' | 'settled' | 'closed'
}

export interface OptionTradeFill {
  tradeId: string
  positionId: string
  contractId: string
  action: 'open-long' | 'open-short' | 'close-long' | 'close-short'
  lots: number
  quantity: number
  premiumPaise: number
  notionalPaise: number
  executedAtTick: Tick
  realisedPnlPaise: number
  /** Limit order that generated this execution, when applicable. */
  orderId?: string
  /** Stable fill identity shared with the controller order's fill record. */
  fillId?: string
  /** Theoretical premium before execution slippage, in paise. */
  referencePremiumPaise?: number
  /** Absolute adverse execution difference from the reference premium. */
  slippagePaise?: number
}

export interface OptionsTradingAccount extends TradingAccount {
  optionPositions: OptionAccountPosition[]
  optionSettlements: OptionSettlementResult[]
  settlementStyle: OptionSettlementStyle
  /** Position IDs already settled; protects restored/replayed saves from duplicates. */
  settledOptionPositionIds: string[]
  optionRealisedPnlPaise: number
  optionTradeLedger: OptionTradeFill[]
}

export interface UnderlyingSettlementPrice {
  underlyingStockId: number
  pricePaise: number
}

export interface OptionExpiryProcessingResult {
  account: OptionsTradingAccount
  settlements: OptionSettlementResult[]
}

export function createOptionsTradingAccount(
  wallet: Wallet,
  portfolio: Portfolio,
  settlementStyle: OptionSettlementStyle = 'cash',
): OptionsTradingAccount {
  if (settlementStyle !== 'cash' && settlementStyle !== 'physical') {
    throw new Error('Settlement style must be cash or physical')
  }

  return {
    ...createTradingAccount(wallet, portfolio),
    optionPositions: [],
    optionSettlements: [],
    settlementStyle,
    settledOptionPositionIds: [],
    optionRealisedPnlPaise: 0,
    optionTradeLedger: [],
  }
}

function validatePosition(position: OptionAccountPosition): void {
  if (!position.positionId.trim()) {
    throw new Error('Option position ID is required')
  }
  if (!position.contract || !position.contract.id.trim()) {
    throw new Error('A valid option contract is required')
  }
  if (position.side !== 'long' && position.side !== 'short') {
    throw new Error('Option position side must be long or short')
  }
  if (!Number.isSafeInteger(position.lots) || position.lots <= 0) {
    throw new Error('Option position lots must be a positive safe integer')
  }
  if (position.status !== 'open') {
    throw new Error('Only open option positions can be added')
  }
}

/** Register an already-open option position. Premium/margin accounting is separate. */
export function addOptionPosition(
  account: OptionsTradingAccount,
  position: Omit<OptionAccountPosition, 'status'>,
): OptionsTradingAccount {
  const nextPosition: OptionAccountPosition = { ...position, status: 'open' }
  validatePosition(nextPosition)

  if (account.optionPositions.some((item) => item.positionId === position.positionId)) {
    throw new Error(`Option position ID already exists: ${position.positionId}`)
  }
  if (account.settledOptionPositionIds.includes(position.positionId)) {
    throw new Error(`Option position was already settled: ${position.positionId}`)
  }

  return {
    ...account,
    optionPositions: [...account.optionPositions, nextPosition],
  }
}

function applyCashFlow(wallet: Wallet, cashFlowPaise: number): Wallet {
  if (!Number.isSafeInteger(cashFlowPaise)) {
    throw new Error('Option settlement cash flow must be a safe integer')
  }
  if (cashFlowPaise === 0) return wallet

  if (cashFlowPaise > 0) {
    const nextBalance = wallet.cashBalancePaise + cashFlowPaise
    if (!Number.isSafeInteger(nextBalance)) {
      throw new Error('Wallet balance exceeds safe integer limits')
    }
    return { ...wallet, cashBalancePaise: nextBalance }
  }

  const debit = -cashFlowPaise
  if (debit > getAvailableCash(wallet)) {
    throw new Error('Insufficient available cash for option expiry settlement')
  }
  return { ...wallet, cashBalancePaise: wallet.cashBalancePaise - debit }
}

function applyPhysicalDelivery(
  portfolio: Portfolio,
  result: OptionSettlementResult,
  positionId: string,
): Portfolio {
  if (result.underlyingUnitsChange === 0) return portfolio

  const side = result.underlyingUnitsChange > 0 ? 'buy' : 'sell'
  const quantity = Math.abs(result.underlyingUnitsChange)
  const notionalPaise = quantity * result.strikePricePaise
  if (!Number.isSafeInteger(notionalPaise)) {
    throw new Error('Physical delivery value exceeds safe integer limits')
  }

  return applyTradeFill(portfolio, {
    orderId: `option-settlement:${positionId}`,
    stockId: result.underlyingStockId,
    side,
    quantity,
    pricePaise: result.strikePricePaise,
    notionalPaise,
    executedAt: result.settledAtTick,
  })
}

/**
 * Settle every open option position whose expiry close has passed.
 * Prices are keyed by underlyingStockId. Missing expiry prices are an error:
 * an expired position must never silently remain unsettled.
 */
export function processOptionExpiries(
  account: OptionsTradingAccount,
  prices: UnderlyingSettlementPrice[],
  atTick: Tick,
): OptionExpiryProcessingResult {
  if (!Number.isSafeInteger(atTick)) {
    throw new Error('Settlement tick must be a safe integer')
  }

  const priceMap = new Map<number, number>()
  for (const item of prices) {
    if (!Number.isSafeInteger(item.underlyingStockId) || item.underlyingStockId < 0) {
      throw new Error('Underlying stock ID must be a non-negative safe integer')
    }
    if (!Number.isSafeInteger(item.pricePaise) || item.pricePaise <= 0) {
      throw new Error('Underlying settlement price must be a positive safe integer')
    }
    priceMap.set(item.underlyingStockId, item.pricePaise)
  }

  let wallet = account.wallet
  let portfolio = account.portfolio
  let optionRealisedPnlPaise = account.optionRealisedPnlPaise
  const settlements: OptionSettlementResult[] = []
  const settledIds = new Set(account.settledOptionPositionIds)
  const updatedPositions = account.optionPositions.map((position) => {
    if (position.status !== 'open' || settledIds.has(position.positionId)) {
      return position
    }

    if (atTick < getOptionExpiryTick(position.contract)) return position

    const settlementPricePaise = priceMap.get(position.contract.underlyingStockId)
    if (settlementPricePaise === undefined) {
      throw new Error(
        `Missing expiry price for underlying stock: ${position.contract.underlyingStockId}`,
      )
    }

    const settlement = settleOptionPosition({
      position,
      settlementPricePaise,
      settlementStyle: account.settlementStyle,
      atTick,
    })

    // Release any short-option margin before applying expiry cash settlement.
    // All calculations use local immutable values, so a failure leaves the
    // caller's original account untouched.
    const marginToRelease = position.side === 'short'
      ? (position.marginReservedPaise ?? 0)
      : 0
    if (marginToRelease > 0) {
      wallet = releaseReservedCash(wallet, marginToRelease)
    }
    wallet = applyCashFlow(wallet, settlement.cashFlowPaise)
    if (settlement.settlementStyle === 'physical') {
      portfolio = applyPhysicalDelivery(portfolio, settlement, position.positionId)
    }

    const entryPremium = position.averageEntryPremiumPaise ?? 0
    const entryValue = entryPremium * settlement.quantity
    const intrinsicValue = settlement.intrinsicValuePerUnitPaise * settlement.quantity
    if (!Number.isSafeInteger(entryValue) || !Number.isSafeInteger(intrinsicValue)) {
      throw new Error('Option expiry P&L exceeds safe integer limits')
    }
    const expiryPnl = position.side === 'long'
      ? intrinsicValue - entryValue
      : entryValue - intrinsicValue
    optionRealisedPnlPaise += expiryPnl
    if (!Number.isSafeInteger(optionRealisedPnlPaise)) {
      throw new Error('Option realised P&L exceeds safe integer limits')
    }

    settlements.push(settlement)
    settledIds.add(position.positionId)
    return { ...position, marginReservedPaise: 0, status: 'settled' as const }
  })

  if (settlements.length === 0) {
    return { account, settlements }
  }

  return {
    account: {
      ...account,
      wallet,
      portfolio,
      optionRealisedPnlPaise,
      optionPositions: updatedPositions,
      optionSettlements: [...account.optionSettlements, ...settlements],
      settledOptionPositionIds: [...settledIds],
    },
    settlements,
  }
}
