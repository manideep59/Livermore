import { describe, expect, it } from 'vitest'
import {
  calculateBlackScholes,
  calculateCallPutPrices,
  standardNormalCdf,
  standardNormalPdf,
} from '../src/engine/options/pricing'

const BASE = {
  spotPricePaise: 10_000_000, // ₹100,000
  strikePricePaise: 10_000_000,
  volatility: 0.2,
  riskFreeRate: 0.05,
  timeToExpiryYears: 1,
}

describe('Black-Scholes option pricing', () => {
  it('calculates a positive call premium for a positive time to expiry', () => {
    const result = calculateBlackScholes({ ...BASE, optionType: 'CE' })

    expect(result.theoreticalPricePaise).toBeGreaterThan(0)
    expect(Number.isFinite(result.d1)).toBe(true)
    expect(Number.isFinite(result.d2)).toBe(true)
  })

  it('calculates a positive put premium for a positive time to expiry', () => {
    const result = calculateBlackScholes({ ...BASE, optionType: 'PE' })

    expect(result.theoreticalPricePaise).toBeGreaterThan(0)
  })

  it('returns intrinsic value for a call exactly at expiry', () => {
    const result = calculateBlackScholes({
      ...BASE,
      spotPricePaise: 12_000,
      strikePricePaise: 10_000,
      optionType: 'CE',
      timeToExpiryYears: 0,
    })

    expect(result.theoreticalPricePaise).toBe(2_000)
  })

  it('returns intrinsic value for a put exactly at expiry', () => {
    const result = calculateBlackScholes({
      ...BASE,
      spotPricePaise: 8_000,
      strikePricePaise: 10_000,
      optionType: 'PE',
      timeToExpiryYears: 0,
    })

    expect(result.theoreticalPricePaise).toBe(2_000)
  })

  it('returns zero at expiry for an out-of-the-money call', () => {
    const result = calculateBlackScholes({
      ...BASE,
      spotPricePaise: 8_000,
      strikePricePaise: 10_000,
      optionType: 'CE',
      timeToExpiryYears: 0,
    })

    expect(result.theoreticalPricePaise).toBe(0)
  })

  it('returns zero at expiry for an out-of-the-money put', () => {
    const result = calculateBlackScholes({
      ...BASE,
      spotPricePaise: 12_000,
      strikePricePaise: 10_000,
      optionType: 'PE',
      timeToExpiryYears: 0,
    })

    expect(result.theoreticalPricePaise).toBe(0)
  })

  it('satisfies put-call parity within approximation tolerance', () => {
    const { call, put } = calculateCallPutPrices(BASE)
    const discountedStrike =
      BASE.strikePricePaise * Math.exp(-BASE.riskFreeRate * BASE.timeToExpiryYears)

    expect(
      call.theoreticalPricePaise - put.theoreticalPricePaise,
    ).toBeCloseTo(BASE.spotPricePaise - discountedStrike, 1)
  })

  it('increases call value when volatility increases', () => {
    const low = calculateBlackScholes({
      ...BASE,
      optionType: 'CE',
      volatility: 0.1,
    })
    const high = calculateBlackScholes({
      ...BASE,
      optionType: 'CE',
      volatility: 0.4,
    })

    expect(high.theoreticalPricePaise).toBeGreaterThan(low.theoreticalPricePaise)
  })

  it('increases put value when volatility increases', () => {
    const low = calculateBlackScholes({
      ...BASE,
      optionType: 'PE',
      volatility: 0.1,
    })
    const high = calculateBlackScholes({
      ...BASE,
      optionType: 'PE',
      volatility: 0.4,
    })

    expect(high.theoreticalPricePaise).toBeGreaterThan(low.theoreticalPricePaise)
  })

  it('rejects a non-positive spot price', () => {
    expect(() =>
      calculateBlackScholes({ ...BASE, optionType: 'CE', spotPricePaise: 0 }),
    ).toThrow(/Spot price/)
  })

  it('rejects a non-positive strike price', () => {
    expect(() =>
      calculateBlackScholes({ ...BASE, optionType: 'CE', strikePricePaise: -1 }),
    ).toThrow(/Strike price/)
  })

  it('rejects zero or negative volatility', () => {
    expect(() =>
      calculateBlackScholes({ ...BASE, optionType: 'CE', volatility: 0 }),
    ).toThrow(/Volatility/)
  })

  it('rejects a negative risk-free rate', () => {
    expect(() =>
      calculateBlackScholes({ ...BASE, optionType: 'CE', riskFreeRate: -0.01 }),
    ).toThrow(/Risk-free rate/)
  })

  it('rejects negative time to expiry', () => {
    expect(() =>
      calculateBlackScholes({ ...BASE, optionType: 'CE', timeToExpiryYears: -1 }),
    ).toThrow(/Time to expiry/)
  })

  it('calculates standard normal CDF reference values', () => {
    expect(standardNormalCdf(0)).toBeCloseTo(0.5, 6)
    expect(standardNormalCdf(1.96)).toBeCloseTo(0.975, 4)
    expect(standardNormalCdf(-1.96)).toBeCloseTo(0.025, 4)
  })

  it('calculates standard normal PDF reference values', () => {
    expect(standardNormalPdf(0)).toBeCloseTo(0.39894228, 7)
    expect(standardNormalPdf(1)).toBeCloseTo(0.24197072, 7)
  })

  it('returns call and put results together', () => {
    const result = calculateCallPutPrices(BASE)

    expect(result.call.optionType).toBe('CE')
    expect(result.put.optionType).toBe('PE')
    expect(result.call.theoreticalPricePaise).toBeGreaterThan(0)
    expect(result.put.theoreticalPricePaise).toBeGreaterThan(0)
  })
})
