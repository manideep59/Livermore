/**
 * Contract-specific synthetic options depth.
 *
 * Unlike the underlying-equity depth reference, every option contract has its
 * own deterministic premium ladder and liquidity budget.
 */
import { hashSeed, hashToUnit } from '../rng'
import type { Tick } from '../clock'
import type { OptionContract } from './contracts'

export interface OptionDepthLevel {
  premiumPaise: number
  lots: number
  orderCount: number
}

export interface OptionDepthSnapshot {
  contractId: string
  tick: Tick
  midPremiumPaise: number
  spreadPaise: number
  bids: OptionDepthLevel[]
  asks: OptionDepthLevel[]
  bidLots: number
  askLots: number
}

function positive(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} must be a positive safe integer`)
}

function roundPremiumTick(value: number): number {
  return Math.max(5, Math.round(value / 5) * 5)
}

export function generateOptionDepth(input: {
  seed: string | number
  contract: OptionContract
  tick: Tick
  midPremiumPaise: number
  bestBidPremiumPaise?: number
  bestAskPremiumPaise?: number
  annualizedVolatility: number
}): OptionDepthSnapshot {
  positive(input.midPremiumPaise, 'Mid premium')
  if (!Number.isSafeInteger(input.tick)) throw new TypeError('Option depth tick must be a safe integer')
  if (!Number.isFinite(input.annualizedVolatility) || input.annualizedVolatility <= 0) throw new RangeError('Volatility must be positive and finite')
  if (!input.contract.id.trim()) throw new TypeError('Option contract ID is required')

  const baseSeed = hashSeed(`${input.seed}:option-depth:${input.contract.id}`)
  const spreadTicks = 1 + Math.floor(Math.min(4, input.annualizedVolatility * 10))
  const bestBid = roundPremiumTick(input.bestBidPremiumPaise ?? input.midPremiumPaise - spreadTicks * 5)
  const bestAsk = roundPremiumTick(input.bestAskPremiumPaise ?? input.midPremiumPaise + spreadTicks * 5)
  if (bestBid > input.midPremiumPaise || bestAsk < input.midPremiumPaise || bestAsk < bestBid) {
    throw new RangeError('Option best bid/ask must bracket the mid premium')
  }
  const spreadPaise = bestAsk - bestBid
  const bids: OptionDepthLevel[] = []
  const asks: OptionDepthLevel[] = []
  for (let level = 0; level < 5; level++) {
    const bidPremiumPaise = roundPremiumTick(bestBid - level * 5)
    const askPremiumPaise = roundPremiumTick(bestAsk + level * 5)
    const bidLots = 1 + Math.floor(hashToUnit(baseSeed, input.tick, level * 2) * 18)
    const askLots = 1 + Math.floor(hashToUnit(baseSeed, input.tick, level * 2 + 1) * 18)
    bids.push({ premiumPaise: bidPremiumPaise, lots: bidLots, orderCount: 1 + Math.floor(hashToUnit(baseSeed, input.tick, level + 20) * 5) })
    asks.push({ premiumPaise: askPremiumPaise, lots: askLots, orderCount: 1 + Math.floor(hashToUnit(baseSeed, input.tick, level + 30) * 5) })
  }
  return {
    contractId: input.contract.id,
    tick: input.tick,
    midPremiumPaise: input.midPremiumPaise,
    spreadPaise,
    bids,
    asks,
    bidLots: bids.reduce((sum, level) => sum + level.lots, 0),
    askLots: asks.reduce((sum, level) => sum + level.lots, 0),
  }
}

export function executeOptionDepth(input: {
  depth: OptionDepthSnapshot
  side: 'buy' | 'sell'
  lots: number
  limitPremiumPaise?: number
}): {
  requestedLots: number
  filledLots: number
  remainingLots: number
  fills: Array<{ premiumPaise: number; lots: number; notionalPaise: number }>
  notionalPaise: number
  averagePremiumPaise: number | null
} {
  positive(input.lots, 'Requested lots')
  if (input.limitPremiumPaise !== undefined) positive(input.limitPremiumPaise, 'Limit premium')
  const levels = input.side === 'buy' ? input.depth.asks : input.depth.bids
  if (input.side !== 'buy' && input.side !== 'sell') throw new TypeError('Invalid options depth side')
  let remainingLots = input.lots
  let notionalPaise = 0
  const fills: Array<{ premiumPaise: number; lots: number; notionalPaise: number }> = []
  for (const level of levels) {
    if (remainingLots <= 0) break
    if (input.limitPremiumPaise !== undefined) {
      const outside = input.side === 'buy'
        ? level.premiumPaise > input.limitPremiumPaise
        : level.premiumPaise < input.limitPremiumPaise
      if (outside) break
    }
    const lots = Math.min(remainingLots, level.lots)
    const notional = lots * level.premiumPaise
    if (!Number.isSafeInteger(notional) || !Number.isSafeInteger(notionalPaise + notional)) throw new RangeError('Option depth notional exceeds safe integer limits')
    fills.push({ premiumPaise: level.premiumPaise, lots, notionalPaise: notional })
    notionalPaise += notional
    remainingLots -= lots
  }
  const filledLots = input.lots - remainingLots
  return {
    requestedLots: input.lots,
    filledLots,
    remainingLots,
    fills,
    notionalPaise,
    averagePremiumPaise: filledLots ? Math.round(notionalPaise / filledLots) : null,
  }
}


/** Return a new depth snapshot with executed lots removed from the consumed side. */
export function consumeOptionDepth(
  depth: OptionDepthSnapshot,
  side: 'buy' | 'sell',
  execution: ReturnType<typeof executeOptionDepth>,
): OptionDepthSnapshot {
  const consumed = new Map<number, number>()
  for (const fill of execution.fills) {
    consumed.set(fill.premiumPaise, (consumed.get(fill.premiumPaise) ?? 0) + fill.lots)
  }
  const reduce = (levels: OptionDepthLevel[]) => levels.map((level) => ({
    ...level,
    lots: Math.max(0, level.lots - (consumed.get(level.premiumPaise) ?? 0)),
  }))
  const bids = side === 'sell' ? reduce(depth.bids) : depth.bids
  const asks = side === 'buy' ? reduce(depth.asks) : depth.asks
  return {
    ...depth,
    bids,
    asks,
    bidLots: bids.reduce((sum, level) => sum + level.lots, 0),
    askLots: asks.reduce((sum, level) => sum + level.lots, 0),
  }
}
