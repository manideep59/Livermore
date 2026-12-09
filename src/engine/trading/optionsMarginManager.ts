/**
 * Automatic options margin management for Livermore.
 *
 * Reconciles short-option margin with the latest SPAN-style risk requirement.
 * It reserves as much available cash as possible, releases excess reservations,
 * and records margin events. It does not liquidate positions.
 *
 * Educational simulation logic; not an exchange margin implementation.
 */
import type { Tick } from '../clock'
import type { UnderlyingRiskMarket, OptionsRiskConfig } from './optionsRisk'
import { DEFAULT_OPTIONS_RISK_CONFIG } from './optionsRisk'
import type { OptionsTradingAccount } from './optionsExecution'
import type { OptionPositionMark } from './optionsMargin'
import {
  DEFAULT_OPTIONS_MONITORING_CONFIG,
  monitorOptionsMargin,
  type OptionsMonitoringConfig,
  type OptionsMonitoringReport,
  type OptionsRiskStatus,
} from './optionsMonitoring'
import { getAvailableCash, releaseReservedCash, reserveCash } from './wallet'

export type OptionsMarginEventType =
  | 'margin-reserved'
  | 'margin-partially-funded'
  | 'margin-released'
  | 'margin-call'
  | 'square-off-required'
  | 'margin-restored'

export interface OptionsMarginEvent {
  id: string
  type: OptionsMarginEventType
  atTick: Tick
  amountPaise: number
  requiredMarginPaise: number
  reservedMarginPaise: number
  shortfallPaise: number
  message: string
}

export interface ManagedOptionsTradingAccount extends OptionsTradingAccount {
  marginEvents: OptionsMarginEvent[]
  lastMarginStatus: OptionsRiskStatus | null
}

export interface OptionsMarginManagementResult {
  account: ManagedOptionsTradingAccount
  monitoring: OptionsMonitoringReport
  requiredMarginPaise: number
  reservedMarginPaise: number
  shortfallPaise: number
  amountReservedPaise: number
  amountReleasedPaise: number
  status: OptionsRiskStatus
  events: OptionsMarginEvent[]
}

function assertSafeNonNegative(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`)
  }
}

function allocateReservedMargin(
  totalPaise: number,
  positions: OptionsMonitoringReport['positions'],
): Map<string, number> {
  const shorts = positions.filter((position) => position.side === 'short')
  const allocations = new Map<string, number>()
  if (shorts.length === 0 || totalPaise === 0) {
    for (const position of shorts) allocations.set(position.positionId, 0)
    return allocations
  }

  // Allocate by marked notional, keeping the account-level reservation exact.
  const weights = shorts.map((position) => {
    const weight = position.marketValuePaise
    assertSafeNonNegative(weight, 'Short position marked value')
    return { positionId: position.positionId, weight: Math.max(1, weight) }
  })
  const totalWeight = weights.reduce((sum, item) => sum + item.weight, 0)
  assertSafeNonNegative(totalWeight, 'Total short position weight')

  let allocated = 0
  for (const item of weights) {
    const share = Math.floor(totalPaise * (item.weight / totalWeight))
    allocations.set(item.positionId, share)
    allocated += share
  }
  let remainder = totalPaise - allocated
  for (const item of weights) {
    if (remainder === 0) break
    allocations.set(item.positionId, (allocations.get(item.positionId) ?? 0) + 1)
    remainder -= 1
  }
  return allocations
}

function makeEvent(
  id: string,
  type: OptionsMarginEventType,
  atTick: Tick,
  amountPaise: number,
  requiredMarginPaise: number,
  reservedMarginPaise: number,
  shortfallPaise: number,
  message: string,
): OptionsMarginEvent {
  return { id, type, atTick, amountPaise, requiredMarginPaise, reservedMarginPaise, shortfallPaise, message }
}

/**
 * Automatically reconcile wallet margin against current option risk.
 *
 * - If margin is short, reserves up to the available cash amount.
 * - If excess margin is reserved, releases the excess.
 * - If available cash cannot cover the requirement, records a margin call.
 * - If even all available cash cannot cover the shortfall, marks square-off required.
 *
 * The input account is never mutated. Repeated calls with unchanged inputs do
 * not create duplicate events unless the risk status or reserved amount changes.
 */
export function manageOptionsMargin(
  account: OptionsTradingAccount | ManagedOptionsTradingAccount,
  marks: OptionPositionMark[],
  markets: UnderlyingRiskMarket[],
  atTick: Tick,
  riskConfig: OptionsRiskConfig = DEFAULT_OPTIONS_RISK_CONFIG,
  monitoringConfig: OptionsMonitoringConfig = DEFAULT_OPTIONS_MONITORING_CONFIG,
): OptionsMarginManagementResult {
  if (!Number.isSafeInteger(atTick)) throw new Error('Margin management tick must be a safe integer')

  const initialReport = monitorOptionsMargin(
    account, marks, markets, atTick, riskConfig, monitoringConfig,
  )
  const openShorts = account.optionPositions.filter(
    (position) => position.status === 'open' && position.side === 'short',
  )
  const currentReserved = openShorts.reduce(
    (sum, position) => sum + (position.marginReservedPaise ?? 0), 0,
  )
  assertSafeNonNegative(currentReserved, 'Currently reserved option margin')

  const availableCash = getAvailableCash(account.wallet)
  assertSafeNonNegative(availableCash, 'Available wallet cash')

  const delta = initialReport.requiredMarginPaise - currentReserved
  const amountReservedPaise = delta > 0 ? Math.min(delta, availableCash) : 0
  const amountReleasedPaise = delta < 0 ? -delta : 0
  const finalReserved = currentReserved + amountReservedPaise - amountReleasedPaise
  assertSafeNonNegative(finalReserved, 'Final reserved option margin')

  let wallet = account.wallet
  if (amountReservedPaise > 0) wallet = reserveCash(wallet, amountReservedPaise)
  if (amountReleasedPaise > 0) wallet = releaseReservedCash(wallet, amountReleasedPaise)

  const allocation = allocateReservedMargin(finalReserved, initialReport.positions)
  const optionPositions = account.optionPositions.map((position) => {
    if (position.status !== 'open' || position.side !== 'short') return position
    return { ...position, marginReservedPaise: allocation.get(position.positionId) ?? 0 }
  })

  const shortfallPaise = Math.max(0, initialReport.requiredMarginPaise - finalReserved)
  const squareOffRequired = shortfallPaise > 0 && availableCash <= 1
  const status: OptionsRiskStatus = squareOffRequired
    ? 'square-off-required'
    : shortfallPaise > 0
      ? 'margin-call'
      : initialReport.status === 'warning'
        ? 'warning'
        : 'healthy'

  const existing = account as Partial<ManagedOptionsTradingAccount>
  const previousStatus = existing.lastMarginStatus ?? null
  const nextEvents: OptionsMarginEvent[] = []
  const eventBase = `${atTick}:${initialReport.requiredMarginPaise}:${finalReserved}`

  if (amountReservedPaise > 0) {
    nextEvents.push(makeEvent(
      `margin-reserved:${eventBase}`, shortfallPaise > 0 ? 'margin-partially-funded' : 'margin-reserved',
      atTick, amountReservedPaise, initialReport.requiredMarginPaise, finalReserved, shortfallPaise,
      shortfallPaise > 0 ? 'Available cash was reserved toward the margin requirement; a shortfall remains.' : 'Additional margin was reserved successfully.',
    ))
  }
  if (amountReleasedPaise > 0) {
    nextEvents.push(makeEvent(
      `margin-released:${eventBase}`, 'margin-released', atTick, amountReleasedPaise,
      initialReport.requiredMarginPaise, finalReserved, shortfallPaise,
      'Excess option margin was released back to available cash.',
    ))
  }
  if (shortfallPaise > 0 && previousStatus !== status) {
    nextEvents.push(makeEvent(
      `margin-call:${eventBase}`, squareOffRequired ? 'square-off-required' : 'margin-call',
      atTick, shortfallPaise, initialReport.requiredMarginPaise, finalReserved, shortfallPaise,
      squareOffRequired ? 'Available cash is insufficient; risk-reducing square-off is required.' : 'Option margin is underfunded; additional cash is required.',
    ))
  }
  if (shortfallPaise === 0 && previousStatus !== null && previousStatus !== 'healthy' && previousStatus !== 'warning') {
    nextEvents.push(makeEvent(
      `margin-restored:${eventBase}`, 'margin-restored', atTick, 0,
      initialReport.requiredMarginPaise, finalReserved, 0,
      'The option margin requirement is fully funded again.',
    ))
  }

  const allEvents = [...(existing.marginEvents ?? []), ...nextEvents]
  const nextAccount: ManagedOptionsTradingAccount = {
    ...account,
    wallet,
    optionPositions,
    marginEvents: allEvents,
    lastMarginStatus: status,
  }

  // The monitoring report is refreshed against the post-management account.
  const monitoring = monitorOptionsMargin(
    nextAccount, marks, markets, atTick, riskConfig, monitoringConfig,
  )

  return {
    account: nextAccount,
    monitoring,
    requiredMarginPaise: initialReport.requiredMarginPaise,
    reservedMarginPaise: finalReserved,
    shortfallPaise,
    amountReservedPaise,
    amountReleasedPaise,
    status,
    events: nextEvents,
  }
}
