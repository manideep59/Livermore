import { describe, expect, it } from 'vitest'
import { calculateBlackScholes } from '../src/engine/options/pricing'
import { calculateImpliedVolatility } from '../src/engine/options/impliedVolatility'

const BASE = {
  spotPricePaise: 10_000_000,
  strikePricePaise: 10_000_000,
  riskFreeRate: 0.05,
  timeToExpiryYears: 0.75,
}

function marketPrice(optionType: 'CE' | 'PE', volatility: number) {
  return calculateBlackScholes({
    ...BASE,
    optionType,
    volatility,
  }).theoreticalPricePaise
}

describe('implied volatility solver', () => {
  it('recovers a known call volatility', () => {
    const premium = marketPrice('CE', 0.25)
    const result = calculateImpliedVolatility({
      ...BASE,
      optionType: 'CE',
      marketPricePaise: premium,
    })

    expect(result.impliedVolatility).toBeCloseTo(0.25, 4)
    expect(Math.abs(result.priceErrorPaise)).toBeLessThanOrEqual(0.01)
  })

  it('recovers a known put volatility', () => {
    const premium = marketPrice('PE', 0.35)
    const result = calculateImpliedVolatility({
      ...BASE,
      optionType: 'PE',
      marketPricePaise: premium,
    })

    expect(result.impliedVolatility).toBeCloseTo(0.35, 4)
  })

  it('returns the model price and signed pricing error', () => {
    const premium = marketPrice('CE', 0.2)
    const result = calculateImpliedVolatility({
      ...BASE,
      optionType: 'CE',
      marketPricePaise: premium,
    })

    expect(result.modelPricePaise).toBeCloseTo(premium, 2)
    expect(result.priceErrorPaise).toBeCloseTo(
      result.modelPricePaise - result.marketPricePaise,
      10,
    )
  })

  it('reports the number of bisection iterations', () => {
    const premium = marketPrice('CE', 0.2)
    const result = calculateImpliedVolatility({
      ...BASE,
      optionType: 'CE',
      marketPricePaise: premium,
    })

    expect(result.iterations).toBeGreaterThan(0)
    expect(result.iterations).toBeLessThanOrEqual(100)
  })

  it('supports custom volatility bounds', () => {
    const premium = marketPrice('PE', 0.6)
    const result = calculateImpliedVolatility({
      ...BASE,
      optionType: 'PE',
      marketPricePaise: premium,
      minVolatility: 0.2,
      maxVolatility: 1,
    })

    expect(result.impliedVolatility).toBeCloseTo(0.6, 4)
  })

  it('supports custom price tolerance', () => {
    const premium = marketPrice('CE', 0.3)
    const result = calculateImpliedVolatility({
      ...BASE,
      optionType: 'CE',
      marketPricePaise: premium,
      priceTolerancePaise: 0.1,
    })

    expect(Math.abs(result.priceErrorPaise)).toBeLessThanOrEqual(0.1)
  })

  it('rejects a market price below the supported model range', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        marketPricePaise: 0,
      }),
    ).toThrow(/below the supported/)
  })

  it('rejects a market price above the supported model range', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        marketPricePaise: BASE.spotPricePaise * 2,
      }),
    ).toThrow(/above the supported/)
  })

  it('rejects zero spot price', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        spotPricePaise: 0,
        marketPricePaise: 100,
      }),
    ).toThrow(/Spot price/)
  })

  it('rejects zero strike price', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        strikePricePaise: 0,
        marketPricePaise: 100,
      }),
    ).toThrow(/Strike price/)
  })

  it('rejects a negative market premium', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'PE',
        marketPricePaise: -1,
      }),
    ).toThrow(/Market option price/)
  })

  it('rejects a negative risk-free rate', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        riskFreeRate: -0.01,
        marketPricePaise: 100,
      }),
    ).toThrow(/Risk-free rate/)
  })

  it('rejects zero time to expiry', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        timeToExpiryYears: 0,
        marketPricePaise: 100,
      }),
    ).toThrow(/Time to expiry/)
  })

  it('rejects invalid volatility bounds', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        marketPricePaise: 100_000,
        minVolatility: 0,
      }),
    ).toThrow(/Minimum volatility/)

    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        marketPricePaise: 100_000,
        minVolatility: 1,
        maxVolatility: 1,
      }),
    ).toThrow(/Maximum volatility/)
  })

  it('rejects invalid tolerance and iteration settings', () => {
    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        marketPricePaise: 100_000,
        priceTolerancePaise: 0,
      }),
    ).toThrow(/Price tolerance/)

    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        marketPricePaise: 100_000,
        maxIterations: 0,
      }),
    ).toThrow(/Maximum iterations/)
  })

  it('throws when the iteration budget is insufficient to converge', () => {
    const premium = marketPrice('CE', 0.4)

    expect(() =>
      calculateImpliedVolatility({
        ...BASE,
        optionType: 'CE',
        marketPricePaise: premium,
        maxIterations: 1,
        priceTolerancePaise: 0.0000001,
      }),
    ).toThrow(/did not converge/)
  })
})
