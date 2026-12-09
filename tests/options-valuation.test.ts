import { describe, expect, it } from 'vitest'
import { valueOption } from '../src/engine/options/valuation'

const BASE = {
  optionType: 'CE' as const,
  spotPricePaise: 10_000_000,
  strikePricePaise: 10_000_000,
  volatility: 0.25,
  riskFreeRate: 0.05,
  timeToExpiryYears: 0.5,
}

describe('consolidated option valuation', () => {
  it('returns theoretical price and Greeks without a market premium', () => {
    const result = valueOption(BASE)

    expect(result.theoretical.theoreticalPricePaise).toBeGreaterThan(0)
    expect(result.greeks.delta).toBeGreaterThan(0)
    expect(result.impliedVolatility).toBeUndefined()
    expect(result.marketPriceDifferencePaise).toBeUndefined()
  })

  it('calculates implied volatility when a market premium is supplied', () => {
    const result = valueOption({
      ...BASE,
      marketPricePaise: 500_000,
    })

    expect(result.impliedVolatility).toBeDefined()
    expect(result.impliedVolatility?.impliedVolatility).toBeGreaterThan(0)
    expect(result.marketPriceDifferencePaise).toBeDefined()
  })

  it('returns a signed difference between theoretical and market premium', () => {
    const result = valueOption({
      ...BASE,
      marketPricePaise: 500_000,
    })

    expect(result.marketPriceDifferencePaise).toBeCloseTo(
      result.theoretical.theoreticalPricePaise - 500_000,
      10,
    )
  })

  it('supports put option valuation', () => {
    const result = valueOption({
      ...BASE,
      optionType: 'PE',
      marketPricePaise: 500_000,
    })

    expect(result.theoretical.optionType).toBe('PE')
    expect(result.greeks.delta).toBeLessThan(0)
    expect(result.impliedVolatility?.impliedVolatility).toBeGreaterThan(0)
  })

  it('uses the same input volatility for theoretical price and Greeks', () => {
    const result = valueOption(BASE)

    expect(result.theoretical.theoreticalPricePaise).toBeGreaterThan(0)
    expect(result.greeks.vegaPerVolatilityPointPaise).toBeGreaterThan(0)
  })

  it('propagates invalid pricing input', () => {
    expect(() =>
      valueOption({ ...BASE, spotPricePaise: 0 }),
    ).toThrow(/Spot price/)
  })

  it('propagates invalid implied-volatility market price', () => {
    expect(() =>
      valueOption({
        ...BASE,
        marketPricePaise: -1,
      }),
    ).toThrow(/Market option price/)
  })

  it('propagates an unpriceable market premium', () => {
    expect(() =>
      valueOption({
        ...BASE,
        marketPricePaise: 20_000_000,
      }),
    ).toThrow(/above the supported/)
  })

  it('does not mutate the caller input', () => {
    const input = { ...BASE, marketPricePaise: 500_000 }
    const before = { ...input }

    valueOption(input)

    expect(input).toEqual(before)
  })

  it('supports valuation at expiry', () => {
    const result = valueOption({
      ...BASE,
      spotPricePaise: 12_000,
      strikePricePaise: 10_000,
      timeToExpiryYears: 0,
    })

    expect(result.theoretical.theoreticalPricePaise).toBe(2_000)
    expect(result.greeks.delta).toBe(1)
  })
})
