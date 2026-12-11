/**
 * Multi-leg options strategy lifecycle.
 *
 * This module tracks coordinated legs independently from individual option
 * orders. It explicitly represents partial execution so the controller can
 * choose to complete, cancel or unwind an exposed leg.
 */
import type { OptionContract } from '../options/contracts'
import type { Tick } from '../clock'

export type OptionStrategyStatus =
  | 'draft'
  | 'working'
  | 'partially-filled'
  | 'filled'
  | 'recovery-required'
  | 'cancelled'
  | 'closed'

export interface OptionStrategyLeg {
  id: string
  contract: OptionContract
  side: 'buy' | 'sell' | 'short'
  lots: number
  limitPricePaise: number
  positionId?: string
  filledLots: number
  orderId?: string
  averagePremiumPaise?: number
  status: 'pending' | 'partially-filled' | 'filled' | 'cancelled' | 'rejected'
}

export interface OptionStrategyPlan {
  id: string
  name: string
  createdAt: Tick
  status: OptionStrategyStatus
  legs: OptionStrategyLeg[]
  recoveryReason?: string
  /** Filled lots already flattened by an explicit recovery operation, keyed by leg ID. */
  recoveredLotsByLeg?: Record<string, number>
  updatedAt: Tick
}

export function createOptionStrategyPlan(input: {
  id: string
  name: string
  createdAt: Tick
  legs: Array<{ id: string; contract: OptionContract; side: OptionStrategyLeg['side']; lots: number; limitPricePaise: number; positionId?: string }>
}): OptionStrategyPlan {
  if (!input.id.trim() || !input.name.trim()) throw new TypeError('Option strategy ID and name are required')
  if (!Number.isSafeInteger(input.createdAt)) throw new TypeError('Option strategy creation tick must be a safe integer')
  if (input.legs.length < 2) throw new Error('A multi-leg option strategy requires at least two legs')
  const ids = new Set<string>()
  const legs = input.legs.map((leg): OptionStrategyLeg => {
    if (!leg.id.trim() || ids.has(leg.id)) throw new Error('Option strategy leg IDs must be unique and non-empty')
    ids.add(leg.id)
    if (!Number.isSafeInteger(leg.lots) || leg.lots <= 0) throw new RangeError('Option strategy lots must be positive')
    if (!Number.isSafeInteger(leg.limitPricePaise) || leg.limitPricePaise <= 0) throw new RangeError('Option strategy limit premium must be positive')
    if (!leg.contract.id.trim() || !Number.isSafeInteger(leg.contract.lotSize) || leg.contract.lotSize <= 0) throw new Error('Option strategy contains an invalid contract')
    return { ...leg, filledLots: 0, status: 'pending' }
  })
  return { id: input.id, name: input.name, createdAt: input.createdAt, status: 'draft', legs, updatedAt: input.createdAt }
}

function deriveStatus(legs: OptionStrategyLeg[]): OptionStrategyStatus {
  if (legs.every((leg) => leg.status === 'filled')) return 'filled'
  const anyFilled = legs.some((leg) => leg.filledLots > 0)
  const anyTerminalWithoutFullFill = legs.some((leg) => leg.status === 'cancelled' || leg.status === 'rejected')
  if (anyFilled && anyTerminalWithoutFullFill) return 'recovery-required'
  if (anyFilled) return 'partially-filled'
  if (legs.every((leg) => leg.status === 'cancelled' || leg.status === 'rejected')) return 'cancelled'
  return 'working'
}

export function attachOptionStrategyOrder(
  plan: OptionStrategyPlan,
  legId: string,
  orderId: string,
  tick: Tick,
): OptionStrategyPlan {
  if (!orderId.trim() || !Number.isSafeInteger(tick) || tick < plan.createdAt) throw new Error('Invalid option strategy order attachment')
  const target = plan.legs.find((leg) => leg.id === legId)
  if (!target) throw new Error(`Option strategy leg not found: ${legId}`)
  if (target.orderId) throw new Error(`Option strategy leg already has an order: ${legId}`)
  const legs = plan.legs.map((leg) => leg.id === legId ? { ...leg, orderId } : leg)
  return { ...plan, legs, status: deriveStatus(legs), updatedAt: tick }
}

export function recordOptionStrategyLegFill(
  plan: OptionStrategyPlan,
  input: { legId: string; filledLots: number; premiumPaise: number; tick: Tick },
): OptionStrategyPlan {
  if (!Number.isSafeInteger(input.filledLots) || input.filledLots <= 0 || !Number.isSafeInteger(input.premiumPaise) || input.premiumPaise <= 0) throw new RangeError('Option strategy fill values must be positive integers')
  const target = plan.legs.find((leg) => leg.id === input.legId)
  if (!target) throw new Error(`Option strategy leg not found: ${input.legId}`)
  if (target.status === 'cancelled' || target.status === 'rejected') throw new Error('Cannot fill a terminal option strategy leg')
  const nextFilled = target.filledLots + input.filledLots
  if (nextFilled > target.lots) throw new RangeError('Option strategy fill exceeds requested lots')
  const previousNotional = (target.averagePremiumPaise ?? 0) * target.filledLots
  const nextNotional = previousNotional + input.premiumPaise * input.filledLots
  if (!Number.isSafeInteger(nextNotional)) throw new RangeError('Option strategy fill notional exceeds safe integer limits')
  const legs = plan.legs.map((leg) => leg.id === input.legId
    ? { ...leg, filledLots: nextFilled, averagePremiumPaise: Math.round(nextNotional / nextFilled), status: nextFilled === leg.lots ? 'filled' as const : 'partially-filled' as const }
    : leg)
  return { ...plan, legs, status: deriveStatus(legs), updatedAt: input.tick }
}

export function markOptionStrategyLegTerminal(
  plan: OptionStrategyPlan,
  input: { legId: string; status: 'cancelled' | 'rejected'; reason?: string; tick: Tick },
): OptionStrategyPlan {
  const target = plan.legs.find((leg) => leg.id === input.legId)
  if (!target) throw new Error(`Option strategy leg not found: ${input.legId}`)
  if (target.status === 'filled') throw new Error('A filled option strategy leg cannot be cancelled or rejected')
  const legs = plan.legs.map((leg) => leg.id === input.legId ? { ...leg, status: input.status } : leg)
  const status = deriveStatus(legs)
  return {
    ...plan,
    legs,
    status,
    ...(status === 'recovery-required' ? { recoveryReason: input.reason ?? 'A strategy leg terminated after another leg filled' } : {}),
    updatedAt: input.tick,
  }
}

export function getOptionStrategyRecoveryLegs(plan: OptionStrategyPlan): OptionStrategyLeg[] {
  if (plan.status !== 'recovery-required') return []
  return plan.legs.flatMap((leg) => {
    const recoveredLots = plan.recoveredLotsByLeg?.[leg.id] ?? 0
    const remainingLots = Math.max(0, leg.filledLots - recoveredLots)
    return remainingLots > 0 ? [{ ...leg, filledLots: remainingLots }] : []
  })
}
