import { hashSeed, hashToUnit } from '../rng'
import { estimateAverageDailyVolume } from './volume'
import type { Stock } from './types'
import type { Tick } from '../clock'

export interface MarketDepthLevel {
  pricePaise: number
  quantity: number
  orderCount: number
}

export interface MarketDepthSnapshot {
  stockId: number
  midPricePaise: number
  spreadPaise: number
  bids: MarketDepthLevel[]
  asks: MarketDepthLevel[]
  generatedAtTick: Tick
  bidQuantity: number
  askQuantity: number
  imbalance: number
}

export interface DepthFill {
  pricePaise: number
  quantity: number
  notionalPaise: number
}

export interface DepthExecution {
  side: 'buy' | 'sell'
  requestedQuantity: number
  filledQuantity: number
  remainingQuantity: number
  fills: DepthFill[]
  averagePricePaise: number | null
  notionalPaise: number
  slippagePaise: number | null
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} must be a positive safe integer`)
}

/**
 * Generate deterministic, synthetic Level-2 depth around the engine quote.
 * This is a simulator liquidity model, not exchange order-book data.
 */
export function generateMarketDepth(
  seed: string | number,
  stock: Stock,
  midPricePaise: number,
  tick: Tick,
  levels = 5,
): MarketDepthSnapshot {
  assertPositiveInteger(midPricePaise, 'Mid price')
  if (!Number.isSafeInteger(tick)) throw new RangeError('Depth tick must be a safe integer')
  if (!Number.isInteger(levels) || levels < 1 || levels > 20) throw new RangeError('Depth levels must be between 1 and 20')
  const tickSizePaise = Math.max(1, Math.round(stock.tickSize * 100))
  const channelSeed = hashSeed(`${seed}:depth:${stock.id}`)
  const spreadTicks = 1 + Math.floor(hashToUnit(channelSeed, tick, 0) * 3)
  const spreadPaise = spreadTicks * tickSizePaise * 2
  const halfSpread = spreadTicks * tickSizePaise
  const averageDailyVolume = estimateAverageDailyVolume(stock, midPricePaise / 100)
  const minuteVolume = Math.max(1, Math.round(averageDailyVolume / 375))
  const makeSide = (side: 'bid' | 'ask'): MarketDepthLevel[] => Array.from({ length: levels }, (_, index) => {
    const pricePaise = side === 'bid'
      ? Math.max(tickSizePaise, midPricePaise - halfSpread - index * tickSizePaise)
      : midPricePaise + halfSpread + index * tickSizePaise
    const variation = 0.55 + hashToUnit(channelSeed, tick, side === 'bid' ? 10 + index : 30 + index) * 1.35
    const depthCurve = 1 / (1 + index * 0.42)
    const quantity = Math.max(1, Math.round(minuteVolume * 0.12 * variation * depthCurve))
    return { pricePaise, quantity, orderCount: 1 + Math.floor(hashToUnit(channelSeed, tick, 50 + index + (side === 'bid' ? 0 : 20)) * 8) }
  })
  const bids = makeSide('bid')
  const asks = makeSide('ask')
  const bidQuantity = bids.reduce((sum, level) => sum + level.quantity, 0)
  const askQuantity = asks.reduce((sum, level) => sum + level.quantity, 0)
  return {
    stockId: stock.id,
    midPricePaise,
    spreadPaise,
    bids,
    asks,
    generatedAtTick: tick,
    bidQuantity,
    askQuantity,
    imbalance: (bidQuantity - askQuantity) / Math.max(1, bidQuantity + askQuantity),
  }
}

/** Consume visible depth in price-time order, respecting an optional limit. */
export function executeAgainstDepth(input: {
  depth: MarketDepthSnapshot
  side: 'buy' | 'sell'
  quantity: number
  limitPricePaise?: number
}): DepthExecution {
  assertPositiveInteger(input.quantity, 'Execution quantity')
  assertPositiveInteger(input.depth.midPricePaise, 'Depth mid price')
  if (input.limitPricePaise !== undefined) assertPositiveInteger(input.limitPricePaise, 'Limit price')
  if (input.side !== 'buy' && input.side !== 'sell') throw new TypeError('Invalid depth execution side')
  for (const level of [...input.depth.bids, ...input.depth.asks]) {
    assertPositiveInteger(level.pricePaise, 'Depth level price')
    assertPositiveInteger(level.quantity, 'Depth level quantity')
  }
  const levels = input.side === 'buy' ? input.depth.asks : input.depth.bids
  let remainingQuantity = input.quantity
  const fills: DepthFill[] = []
  let notionalPaise = 0
  for (const level of levels) {
    if (remainingQuantity <= 0) break
    if (input.limitPricePaise !== undefined) {
      const outsideLimit = input.side === 'buy'
        ? level.pricePaise > input.limitPricePaise
        : level.pricePaise < input.limitPricePaise
      if (outsideLimit) break
    }
    const quantity = Math.min(remainingQuantity, level.quantity)
    if (quantity <= 0) continue
    const value = quantity * level.pricePaise
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(notionalPaise + value)) {
      throw new RangeError('Depth execution notional exceeds safe integer limits')
    }
    fills.push({ pricePaise: level.pricePaise, quantity, notionalPaise: value })
    notionalPaise += value
    remainingQuantity -= quantity
  }
  const filledQuantity = input.quantity - remainingQuantity
  const averagePricePaise = filledQuantity > 0 ? Math.round(notionalPaise / filledQuantity) : null
  return {
    side: input.side,
    requestedQuantity: input.quantity,
    filledQuantity,
    remainingQuantity,
    fills,
    averagePricePaise,
    notionalPaise,
    slippagePaise: averagePricePaise === null ? null : Math.abs(averagePricePaise - input.depth.midPricePaise),
  }
}
