
import { describe, expect, it } from 'vitest'

import { makeTick } from '../src/engine/clock'
import { generateStocks } from '../src/engine/market/generator'

import {
  estimateAverageDailyVolume,
  generateMinuteVolume,
  intradayVolumeWeight,
} from '../src/engine/market/volume'

const stock = generateStocks('volume-test', 1)[0]

describe('synthetic volume engine', () => {
  it('estimates a positive average daily volume', () => {
    const volume = estimateAverageDailyVolume(
      stock,
      stock.listingPrice,
    )

    expect(volume).toBeGreaterThan(0)
    expect(Number.isInteger(volume)).toBe(true)
  })

  it('produces deterministic volume for the same inputs', () => {
    const tick = makeTick(2026, 1, 5, 9, 15)

    const first = generateMinuteVolume(
      'same-seed',
      stock,
      stock.listingPrice,
      tick,
      0,
    )

    const second = generateMinuteVolume(
      'same-seed',
      stock,
      stock.listingPrice,
      tick,
      0,
    )

    expect(first).toBe(second)
  })

  it('produces different volume for different seeds', () => {
    const tick = makeTick(2026, 1, 5, 9, 15)

    const first = generateMinuteVolume(
      'seed-one',
      stock,
      stock.listingPrice,
      tick,
      0,
    )

    const second = generateMinuteVolume(
      'seed-two',
      stock,
      stock.listingPrice,
      tick,
      0,
    )

    expect(first).not.toBe(second)
  })

  it('creates an opening and closing activity pattern', () => {
    const opening = intradayVolumeWeight(0)
    const middle = intradayVolumeWeight(187)
    const closing = intradayVolumeWeight(374)

    expect(opening).toBeGreaterThan(middle)
    expect(closing).toBeGreaterThan(middle)
  })

  it('normalises the intraday profile to approximately one', () => {
    let total = 0

    for (let minute = 0; minute < 375; minute++) {
      total += intradayVolumeWeight(minute)
    }

    expect(total).toBeCloseTo(1, 10)
  })

  it('rejects invalid prices', () => {
    expect(() =>
      estimateAverageDailyVolume(stock, 0),
    ).toThrow(RangeError)

    expect(() =>
      estimateAverageDailyVolume(stock, -10),
    ).toThrow(RangeError)
  })

  it('rejects invalid session minutes', () => {
    expect(() => intradayVolumeWeight(-1)).toThrow(RangeError)
    expect(() => intradayVolumeWeight(375)).toThrow(RangeError)
    expect(() => intradayVolumeWeight(1.5)).toThrow(RangeError)
  })

  it('rejects a tick outside market hours', () => {
    expect(() =>
      generateMinuteVolume(
        'test',
        stock,
        stock.listingPrice,
        makeTick(2026, 1, 5, 15, 30),
        375,
      ),
    ).toThrow(RangeError)
  })

  it('generates non-negative integer volume', () => {
    const volume = generateMinuteVolume(
      'integer-test',
      stock,
      stock.listingPrice,
      makeTick(2026, 1, 5, 9, 15),
      0,
    )

    expect(volume).toBeGreaterThanOrEqual(0)
    expect(Number.isInteger(volume)).toBe(true)
  })
})
