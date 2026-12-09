import { describe, expect, it } from 'vitest'
import { calculateOptionGreeks } from '../src/engine/options/greeks'

const BASE = {
  spotPricePaise: 10_000_000,
  strikePricePaise: 10_000_000,
  volatility: 0.2,
  riskFreeRate: 0.05,
  timeToExpiryYears: 1,
}

describe('Black-Scholes option Greeks', () => {
  it('returns a positive call delta between zero and one', () => {
    const greeks = calculateOptionGreeks({ ...BASE, optionType: 'CE' })

    expect(greeks.delta).toBeGreaterThan(0)
    expect(greeks.delta).toBeLessThan(1)
  })

  it('returns a negative put delta between minus one and zero', () => {
    const greeks = calculateOptionGreeks({ ...BASE, optionType: 'PE' })

    expect(greeks.delta).toBeLessThan(0)
    expect(greeks.delta).toBeGreaterThan(-1)
  })

  it('returns positive gamma for a call', () => {
    expect(calculateOptionGreeks({ ...BASE, optionType: 'CE' }).gamma).toBeGreaterThan(0)
  })

  it('returns the same gamma for call and put at the same inputs', () => {
    const call = calculateOptionGreeks({ ...BASE, optionType: 'CE' })
    const put = calculateOptionGreeks({ ...BASE, optionType: 'PE' })

    expect(call.gamma).toBeCloseTo(put.gamma, 12)
  })

  it('returns positive vega for a call and a put', () => {
    expect(
      calculateOptionGreeks({ ...BASE, optionType: 'CE' }).vegaPerVolatilityPointPaise,
    ).toBeGreaterThan(0)
    expect(
      calculateOptionGreeks({ ...BASE, optionType: 'PE' }).vegaPerVolatilityPointPaise,
    ).toBeGreaterThan(0)
  })

  it('returns negative rho for a put and positive rho for a call', () => {
    const call = calculateOptionGreeks({ ...BASE, optionType: 'CE' })
    const put = calculateOptionGreeks({ ...BASE, optionType: 'PE' })

    expect(call.rhoPerRatePointPaise).toBeGreaterThan(0)
    expect(put.rhoPerRatePointPaise).toBeLessThan(0)
  })

  it('returns negative theta for a non-dividend-paying call', () => {
    const greeks = calculateOptionGreeks({ ...BASE, optionType: 'CE' })

    expect(greeks.thetaPerYearPaise).toBeLessThan(0)
  })

  it('converts annual theta to calendar-day theta using 365 days', () => {
    const greeks = calculateOptionGreeks({ ...BASE, optionType: 'PE' })

    expect(greeks.thetaPerDayPaise).toBeCloseTo(greeks.thetaPerYearPaise / 365, 12)
  })

  it('reports vega per one volatility percentage point', () => {
    const greeks = calculateOptionGreeks({ ...BASE, optionType: 'CE' })

    expect(greeks.vegaPerVolatilityPointPaise).toBeGreaterThan(0)
    expect(greeks.vegaPerVolatilityPointPaise).toBeLessThan(10_000_000)
  })

  it('uses finite delta conventions at expiry for an in-the-money call', () => {
    const greeks = calculateOptionGreeks({
      ...BASE,
      spotPricePaise: 11_000,
      strikePricePaise: 10_000,
      optionType: 'CE',
      timeToExpiryYears: 0,
    })

    expect(greeks.delta).toBe(1)
    expect(greeks.gamma).toBe(0)
    expect(greeks.vegaPerVolatilityPointPaise).toBe(0)
  })

  it('uses finite delta conventions at expiry for an in-the-money put', () => {
    const greeks = calculateOptionGreeks({
      ...BASE,
      spotPricePaise: 9_000,
      strikePricePaise: 10_000,
      optionType: 'PE',
      timeToExpiryYears: 0,
    })

    expect(greeks.delta).toBe(-1)
  })

  it('uses half-delta convention for at-the-money options at expiry', () => {
    const call = calculateOptionGreeks({
      ...BASE,
      optionType: 'CE',
      timeToExpiryYears: 0,
    })
    const put = calculateOptionGreeks({
      ...BASE,
      optionType: 'PE',
      timeToExpiryYears: 0,
    })

    expect(call.delta).toBe(0.5)
    expect(put.delta).toBe(-0.5)
  })

  it('returns zero delta for out-of-the-money options at expiry', () => {
    const call = calculateOptionGreeks({
      ...BASE,
      spotPricePaise: 9_000,
      strikePricePaise: 10_000,
      optionType: 'CE',
      timeToExpiryYears: 0,
    })
    const put = calculateOptionGreeks({
      ...BASE,
      spotPricePaise: 11_000,
      strikePricePaise: 10_000,
      optionType: 'PE',
      timeToExpiryYears: 0,
    })

    expect(call.delta).toBe(0)
    expect(put.delta).toBe(0)
  })

  it('returns zero theta, vega and rho at expiry', () => {
    const greeks = calculateOptionGreeks({
      ...BASE,
      optionType: 'CE',
      timeToExpiryYears: 0,
    })

    expect(greeks.thetaPerYearPaise).toBe(0)
    expect(greeks.vegaPerVolatilityPointPaise).toBe(0)
    expect(greeks.rhoPerRatePointPaise).toBe(0)
  })

  it('rejects a non-positive spot price', () => {
    expect(() =>
      calculateOptionGreeks({ ...BASE, optionType: 'CE', spotPricePaise: 0 }),
    ).toThrow(/Spot price/)
  })

  it('rejects a non-positive strike price', () => {
    expect(() =>
      calculateOptionGreeks({ ...BASE, optionType: 'CE', strikePricePaise: 0 }),
    ).toThrow(/Strike price/)
  })

  it('rejects non-positive volatility', () => {
    expect(() =>
      calculateOptionGreeks({ ...BASE, optionType: 'CE', volatility: 0 }),
    ).toThrow(/Volatility/)
  })

  it('rejects a negative risk-free rate', () => {
    expect(() =>
      calculateOptionGreeks({ ...BASE, optionType: 'CE', riskFreeRate: -0.1 }),
    ).toThrow(/Risk-free rate/)
  })

  it('rejects negative time to expiry', () => {
    expect(() =>
      calculateOptionGreeks({ ...BASE, optionType: 'CE', timeToExpiryYears: -0.1 }),
    ).toThrow(/Time to expiry/)
  })
})
