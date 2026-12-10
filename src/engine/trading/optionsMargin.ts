/**
 * Options margin integration for Livermore.
 *
 * Revalues open option positions with the configurable SPAN-style risk engine,
 * then synchronizes the wallet's reserved cash with the resulting requirement.
 * This is an educational simulation model, not an exchange margin replica.
 */
import type { Tick } from '../clock'
import type { OptionContract } from '../options/contracts'
import {
  calculateOptionsRisk,
  DEFAULT_OPTIONS_RISK_CONFIG,
  type OptionsRiskConfig,
  type OptionsRiskReport,
  type UnderlyingRiskMarket,
} from './optionsRisk'
import type { OptionsTradingAccount } from './optionsExecution'
import { releaseReservedCash, reserveCash } from './wallet'

export interface OptionPositionMark {
  positionId: string
  /** Current theoretical mid/mark premium per underlying unit, in paise. */
  markPremiumPaise: number
  /** Optional executable buyer price; used when closing a short position. */
  bidPricePaise?: number
  /** Optional executable seller price; used when buying back a short position. */
  askPricePaise?: number
}

export interface OptionsMarginResult {
  account: OptionsTradingAccount
  riskReport: OptionsRiskReport
  marginRequiredPaise: number
  marginReservedPaise: number
  marginChangePaise: number
}

function positiveSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive safe integer`)
  }
}

function allocateMargin(
  totalMarginPaise: number,
  shortPositions: OptionsTradingAccount['optionPositions'],
  markets: UnderlyingRiskMarket[],
): Map<string, number> {
  const allocations = new Map<string, number>()
  if (shortPositions.length === 0 || totalMarginPaise === 0) {
    for (const position of shortPositions) allocations.set(position.positionId, 0)
    return allocations
  }

  const marketByStock = new Map(markets.map((market) => [market.underlyingStockId, market]))
  const weights = shortPositions.map((position) => {
    const market = marketByStock.get(position.contract.underlyingStockId)
    if (!market) throw new Error(`Missing market data for underlying ${position.contract.underlyingStockId}`)
    const quantity = position.lots * position.contract.lotSize
    const weight = quantity * market.spotPricePaise
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(weight) || weight <= 0) {
      throw new Error('Short position notional exceeds safe integer limits')
    }
    return { positionId: position.positionId, weight }
  })
  const totalWeight = weights.reduce((sum, item) => sum + item.weight, 0)
  if (!Number.isSafeInteger(totalWeight) || totalWeight <= 0) {
    throw new Error('Total short-option notional exceeds safe integer limits')
  }

  let allocated = 0
  for (const item of weights) {
    const share = Math.floor(totalMarginPaise * (item.weight / totalWeight))
    if (!Number.isSafeInteger(share)) throw new Error('Margin allocation exceeds safe integer limits')
    allocations.set(item.positionId, share)
    allocated += share
  }
  let remainder = totalMarginPaise - allocated
  for (const item of weights) {
    if (remainder <= 0) break
    allocations.set(item.positionId, (allocations.get(item.positionId) ?? 0) + 1)
    remainder -= 1
  }
  return allocations
}

/**
 * Recalculate short-option margin and synchronize reserved wallet cash.
 * A mark is required for every open position. Long-only portfolios reserve
 * zero option margin because long premiums are paid when positions are opened.
 */
export function revalueOptionsMargin(
  account: OptionsTradingAccount,
  marks: OptionPositionMark[],
  markets: UnderlyingRiskMarket[],
  atTick: Tick,
  config: OptionsRiskConfig = DEFAULT_OPTIONS_RISK_CONFIG,
): OptionsMarginResult {
  if (!Number.isSafeInteger(atTick)) throw new Error('Margin calculation tick must be a safe integer')

  const openPositions = account.optionPositions.filter((position) => position.status === 'open')
  const marksById = new Map<string, number>()
  for (const mark of marks) {
    if (!mark.positionId.trim()) throw new Error('Position mark ID is required')
    positiveSafeInteger(mark.markPremiumPaise, 'Marked option premium')
    if (marksById.has(mark.positionId)) throw new Error(`Duplicate mark for position ${mark.positionId}`)
    marksById.set(mark.positionId, mark.markPremiumPaise)
  }

  const riskPositions = openPositions.map((position) => {
    const markPremiumPaise = marksById.get(position.positionId)
    if (markPremiumPaise === undefined) throw new Error(`Missing option mark for position ${position.positionId}`)
    return {
      positionId: position.positionId,
      contract: position.contract as OptionContract,
      side: position.side,
      lots: position.lots,
      markPremiumPaise,
    }
  })

  const riskReport = calculateOptionsRisk(riskPositions, markets, atTick, config)
  const shortPositions = openPositions.filter((position) => position.side === 'short')
  const marginRequiredPaise = shortPositions.length > 0 ? riskReport.totalMarginRequiredPaise : 0
  const allocations = allocateMargin(marginRequiredPaise, shortPositions, markets)

  const currentReservedPaise = shortPositions.reduce(
    (sum, position) => sum + (position.marginReservedPaise ?? 0),
    0,
  )
  if (!Number.isSafeInteger(currentReservedPaise)) throw new Error('Existing reserved option margin exceeds safe integer limits')
  const marginChangePaise = marginRequiredPaise - currentReservedPaise

  let wallet = account.wallet
  if (marginChangePaise > 0) {
    wallet = reserveCash(wallet, marginChangePaise)
  } else if (marginChangePaise < 0) {
    wallet = releaseReservedCash(wallet, -marginChangePaise)
  }

  const optionPositions = account.optionPositions.map((position) => {
    if (position.status !== 'open' || position.side !== 'short') return position
    return { ...position, marginReservedPaise: allocations.get(position.positionId) ?? 0 }
  })

  const nextAccount = marginChangePaise === 0 && optionPositions.every(
    (position, index) => position === account.optionPositions[index],
  )
    ? account
    : { ...account, wallet, optionPositions }

  return {
    account: nextAccount,
    riskReport,
    marginRequiredPaise,
    marginReservedPaise: marginRequiredPaise,
    marginChangePaise,
  }
}
