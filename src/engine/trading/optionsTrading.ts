/**
 * Option trade execution and position accounting.
 *
 * This first execution layer fills immediately against a supplied, current
 * option premium. It supports long/short opening and closing, partial closes,
 * average entry premium, realised P&L and externally-calculated short margin.
 * It intentionally does not calculate exchange SPAN/Exposure margin or fees.
 */

import type { Tick } from '../clock'
import { getOptionExpiryTick } from '../options/contracts'
import type { OptionContract } from '../options/contracts'
import type {
  OptionAccountPosition,
  OptionTradeFill,
  OptionsTradingAccount,
} from './optionsExecution'
import {
  creditCash,
  getAvailableCash,
  releaseReservedCash,
  reserveCash,
  withdrawCash,
} from './wallet'

export type OptionTradeAction =
  | 'open-long'
  | 'open-short'
  | 'close-long'
  | 'close-short'

export interface OptionExecutionQuote {
  contractId: string
  /** Executable option premium per underlying unit, in paise. */
  premiumPaise: number
  observedAtTick: Tick
  status: 'active' | 'expired'
}

export interface ExecuteOptionTradeInput {
  tradeId: string
  action: OptionTradeAction
  contract: OptionContract
  lots: number
  executedAtTick: Tick
  quote: OptionExecutionQuote
  /** Required for opening a short; supplied by the margin/risk calculator. */
  marginRequiredPaise?: number
  /** Required for closing; identifies the existing position. */
  positionId?: string
}

export interface OptionTradeExecutionResult {
  account: OptionsTradingAccount
  fill: OptionTradeFill
  position: OptionAccountPosition
}

function positiveSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive safe integer`)
  }
}

function safeProduct(a: number, b: number, label: string): number {
  const value = a * b
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} exceeds safe integer limits`)
  }
  return value
}

function validateTradeInput(input: ExecuteOptionTradeInput): void {
  if (!input.tradeId.trim()) throw new Error('Trade ID is required')
  if (!Number.isSafeInteger(input.executedAtTick)) {
    throw new Error('Execution tick must be a safe integer')
  }
  positiveSafeInteger(input.lots, 'Lots')
  positiveSafeInteger(input.quote.premiumPaise, 'Option premium')
  if (input.quote.contractId !== input.contract.id) {
    throw new Error('Execution quote does not match the option contract')
  }
  if (input.quote.observedAtTick !== input.executedAtTick) {
    throw new Error('Option execution quote is stale')
  }
  if (input.quote.status !== 'active') {
    throw new Error('Expired option contracts cannot be traded')
  }
  if (input.executedAtTick >= getOptionExpiryTick(input.contract)) {
    throw new Error('Option contract has expired')
  }
  if (
    input.action === 'open-short' &&
    (input.marginRequiredPaise === undefined ||
      !Number.isSafeInteger(input.marginRequiredPaise) ||
      input.marginRequiredPaise <= 0)
  ) {
    throw new Error('A positive margin requirement is required to open a short')
  }
  if (
    input.action.startsWith('close-') &&
    (!input.positionId || !input.positionId.trim())
  ) {
    throw new Error('Position ID is required to close an option position')
  }
}

function appendFill(
  account: OptionsTradingAccount,
  fill: OptionTradeFill,
): OptionsTradingAccount {
  if (account.optionTradeLedger.some((item) => item.tradeId === fill.tradeId)) {
    throw new Error(`Option trade ID already exists: ${fill.tradeId}`)
  }
  return {
    ...account,
    optionTradeLedger: [...account.optionTradeLedger, fill],
    optionRealisedPnlPaise: account.optionRealisedPnlPaise + fill.realisedPnlPaise,
  }
}

function makePositionId(tradeId: string): string {
  return `option-position:${tradeId}`
}

/** Execute one immediate option trade using the supplied executable premium. */
export function executeOptionTrade(
  account: OptionsTradingAccount,
  input: ExecuteOptionTradeInput,
): OptionTradeExecutionResult {
  validateTradeInput(input)

  const quantity = safeProduct(input.lots, input.contract.lotSize, 'Option quantity')
  const notionalPaise = safeProduct(quantity, input.quote.premiumPaise, 'Option premium value')
  let wallet = account.wallet
  let positions = [...account.optionPositions]
  let position: OptionAccountPosition
  let realisedPnlPaise = 0
  let marginReservedPaise = 0

  if (input.action === 'open-long' || input.action === 'open-short') {
    const positionId = input.positionId?.trim() || makePositionId(input.tradeId)
    const existingPosition = positions.find((item) => item.positionId === positionId)
    const expectedSide = input.action === 'open-long' ? 'long' : 'short'
    if (existingPosition && (
      existingPosition.status !== 'open' ||
      existingPosition.contract.id !== input.contract.id ||
      existingPosition.side !== expectedSide
    )) {
      throw new Error('An existing position must be open and match contract and side')
    }

    if (input.action === 'open-long') {
      if (notionalPaise > getAvailableCash(wallet)) {
        throw new Error('Insufficient available cash to buy option premium')
      }
      wallet = withdrawCash(wallet, notionalPaise)
      const oldLots = existingPosition?.lots ?? 0
      const totalLots = oldLots + input.lots
      positiveSafeInteger(totalLots, 'Total position lots')
      const oldEntryValue = safeProduct(oldLots, existingPosition?.averageEntryPremiumPaise ?? 0, 'Existing entry value')
      const newEntryValue = safeProduct(input.lots, input.quote.premiumPaise, 'New entry value')
      position = {
        positionId,
        contract: input.contract,
        side: 'long',
        lots: totalLots,
        averageEntryPremiumPaise: Math.round((oldEntryValue + newEntryValue) / totalLots),
        marginReservedPaise: 0,
        status: 'open',
      }
    } else {
      marginReservedPaise = input.marginRequiredPaise as number
      if (!Number.isSafeInteger((existingPosition?.marginReservedPaise ?? 0) + marginReservedPaise)) {
        throw new Error('Total short-option margin exceeds safe integer limits')
      }
      wallet = reserveCash(wallet, marginReservedPaise)
      wallet = creditCash(wallet, notionalPaise)
      const oldLots = existingPosition?.lots ?? 0
      const totalLots = oldLots + input.lots
      positiveSafeInteger(totalLots, 'Total position lots')
      const oldEntryValue = safeProduct(oldLots, existingPosition?.averageEntryPremiumPaise ?? 0, 'Existing entry value')
      const newEntryValue = safeProduct(input.lots, input.quote.premiumPaise, 'New entry value')
      position = {
        positionId,
        contract: input.contract,
        side: 'short',
        lots: totalLots,
        averageEntryPremiumPaise: Math.round((oldEntryValue + newEntryValue) / totalLots),
        marginReservedPaise: (existingPosition?.marginReservedPaise ?? 0) + marginReservedPaise,
        status: 'open',
      }
    }
    if (existingPosition) {
      positions = positions.map((item) => item.positionId === positionId ? position : item)
    } else {
      positions.push(position)
    }
  } else {
    const target = positions.find((item) => item.positionId === input.positionId)
    if (!target || target.status !== 'open') {
      throw new Error(`Open option position not found: ${input.positionId}`)
    }
    if (target.contract.id !== input.contract.id) {
      throw new Error('Closing contract does not match the open position')
    }
    const expectedSide = input.action === 'close-long' ? 'long' : 'short'
    if (target.side !== expectedSide) {
      throw new Error(`Cannot ${input.action} a ${target.side} position`)
    }
    if (input.lots > target.lots) {
      throw new Error('Cannot close more lots than the open position')
    }

    const entryPremium = target.averageEntryPremiumPaise ?? 0
    if (entryPremium <= 0) {
      throw new Error('Position is missing its entry premium and cannot be closed')
    }
    const entryNotional = safeProduct(quantity, entryPremium, 'Entry premium value')

    if (input.action === 'close-long') {
      wallet = creditCash(wallet, notionalPaise)
      realisedPnlPaise = notionalPaise - entryNotional
    } else {
      if (notionalPaise > getAvailableCash(wallet)) {
        throw new Error('Insufficient available cash to buy back short option')
      }
      wallet = withdrawCash(wallet, notionalPaise)
      realisedPnlPaise = entryNotional - notionalPaise
      const originalMargin = target.marginReservedPaise ?? 0
      marginReservedPaise = input.lots === target.lots
        ? originalMargin
        : Math.floor(originalMargin * input.lots / target.lots)
      if (marginReservedPaise > 0) {
        wallet = releaseReservedCash(wallet, marginReservedPaise)
      }
    }

    const remainingLots = target.lots - input.lots
    position = remainingLots === 0
      ? { ...target, lots: 0, marginReservedPaise: 0, status: 'closed' }
      : {
          ...target,
          lots: remainingLots,
          marginReservedPaise: (target.marginReservedPaise ?? 0) - marginReservedPaise,
        }
    positions = positions.map((item) => item.positionId === target.positionId ? position : item)
  }

  if (!Number.isSafeInteger(account.optionRealisedPnlPaise + realisedPnlPaise)) {
    throw new Error('Option realised P&L exceeds safe integer limits')
  }

  const fill: OptionTradeFill = {
    tradeId: input.tradeId,
    positionId: position.positionId,
    contractId: input.contract.id,
    action: input.action,
    lots: input.lots,
    quantity,
    premiumPaise: input.quote.premiumPaise,
    notionalPaise,
    executedAtTick: input.executedAtTick,
    realisedPnlPaise,
  }

  const withPositions: OptionsTradingAccount = {
    ...account,
    wallet,
    optionPositions: positions,
  }
  const nextAccount = appendFill(withPositions, fill)

  return { account: nextAccount, fill, position }
}
