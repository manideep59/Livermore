
import { tickToParts, type Tick } from '../clock'
import { hashSeed, hashToUnit } from '../rng'
import type { Stock } from './types'

/**
 * Estimate average daily traded shares from market capitalisation.
 *
 * marketCapCr is expressed in crore rupees.
 * The estimate is a simulation assumption, not real exchange data.
 */
export function estimateAverageDailyVolume(
  stock: Stock,
  price: number,
): number {
  if (!Number.isFinite(price) || price <= 0) {
    throw new RangeError('price must be a positive finite number')
  }

  const sharesOutstanding = (stock.marketCapCr * 10_000_000) / price

  const turnoverRate: Record<Stock['capTier'], number> = {
    large: 0.008,
    mid: 0.012,
    small: 0.018,
  }

  return Math.max(
    1,
    Math.round(sharesOutstanding * turnoverRate[stock.capTier]),
  )
}

/**
 * U-shaped intraday activity profile.
 * Returns the relative weight for one minute of a 375-minute session.
 */

function rawIntradayWeight(minute: number): number {
  const x = (minute + 0.5) / 375

  return (
    1 +
    2.2 * Math.exp(-8 * x) +
    2.2 * Math.exp(-8 * (1 - x))
  )
}

// Calculate the normalisation factor only once.
const TOTAL_INTRADAY_WEIGHT = Array.from(
  { length: 375 },
  (_, minute) => rawIntradayWeight(minute),
).reduce((sum, weight) => sum + weight, 0)

export function intradayVolumeWeight(
  minuteOfSession: number,
): number {
  if (
    !Number.isInteger(minuteOfSession) ||
    minuteOfSession < 0 ||
    minuteOfSession >= 375
  ) {
    throw new RangeError('minuteOfSession must be between 0 and 374')
  }

  return rawIntradayWeight(minuteOfSession) / TOTAL_INTRADAY_WEIGHT
}


/**
 * Generate deterministic volume for one stock and one simulated minute.
 *
 * The same seed, stock, price and tick produce the same result.
 * This function does not consume or modify the price engine's RNG.
 */
export function generateMinuteVolume(
  seed: string | number,
  stock: Stock,
  price: number,
  tick: Tick,
  minuteOfSession: number,
): number {
  if (
    !Number.isInteger(minuteOfSession) ||
    minuteOfSession < 0 ||
    minuteOfSession >= 375
  ) {
    throw new RangeError('minuteOfSession must be between 0 and 374')
  }

  const parts = tickToParts(tick)

  if (
    parts.minuteOfDay < 555 ||
    parts.minuteOfDay >= 930
  ) {
    throw new RangeError('tick must fall within market hours')
  }

  const stockSeed = hashSeed(`${seed}:volume:${stock.id}`)

  // Independent random channels prevent one calculation from
  // affecting another.
  const variation = hashToUnit(stockSeed, tick, 0)
  const spikeChance = hashToUnit(stockSeed, tick, 1)
  const spikeMagnitude = hashToUnit(stockSeed, tick, 2)

  const averageDailyVolume = estimateAverageDailyVolume(stock, price)
  const expectedVolume =
    averageDailyVolume * intradayVolumeWeight(minuteOfSession)

  const ordinaryVariation = 0.65 + variation * 0.7

  // Occasional bursts of unusually high activity.
  const spikeMultiplier =
    spikeChance < 0.008
      ? 2 + spikeMagnitude * 4
      : 1

  return Math.max(
    0,
    Math.round(
      expectedVolume * ordinaryVariation * spikeMultiplier,
    ),
  )
}
