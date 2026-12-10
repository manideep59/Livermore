import { describe, expect, it } from 'vitest'
import { makeTick, tickToParts } from '../src/engine/clock'
import { createOptionContract } from '../src/engine/options/contracts'
import { priceOptionContract, priceOptionContracts } from '../src/engine/options/market'

const SEED = 12345
const NOW = makeTick(2026, 1, 7, 10, 0)
const EXPIRY_DAY = tickToParts(makeTick(2026, 1, 15)).dayIndex

const contract = createOptionContract(
  {
    underlyingStockId: 2,
    optionType: 'CE',
    strikePricePaise: 1_000_000,
    expiryDayIndex: EXPIRY_DAY,
    lotSize: 25,
  },
  { calendarSeed: SEED, nowTick: NOW },
)

const CONDITIONS = {
  underlyingPricePaise: 1_050_000,
  annualizedVolatility: 0.25,
  riskFreeRate: 0.05,
}

describe('dynamic option market pricing', () => {
  it('prices a contract and returns its valuation and market metadata', () => {
    const quote = priceOptionContract(contract, CONDITIONS, NOW)

    expect(quote.contractId).toBe(contract.id)
    expect(quote.underlyingStockId).toBe(contract.underlyingStockId)
    expect(quote.status).toBe('active')
    expect(quote.valuation.theoretical.theoreticalPricePaise).toBeGreaterThan(0)
    expect(quote.timeToExpiryYears).toBeGreaterThan(0)
    expect(quote.bidPricePaise).toBeGreaterThan(0)
    expect(quote.askPricePaise).toBeGreaterThan(quote.bidPricePaise!)
    expect(quote.spreadPaise).toBe(quote.askPricePaise! - quote.bidPricePaise!)
    expect(quote.bidPricePaise! % 5).toBe(0)
    expect(quote.askPricePaise! % 5).toBe(0)
    expect(quote.midPricePaise).toBe(quote.premiumPaise)
  })

  it('uses the contract strike and option type in valuation', () => {
    const quote = priceOptionContract(contract, CONDITIONS, NOW)

    expect(quote.valuation.theoretical.optionType).toBe('CE')
    expect(quote.strikePricePaise).toBe(contract.strikePricePaise)
  })

  it('recalculates premium when the underlying price changes', () => {
    const lower = priceOptionContract(
      contract,
      { ...CONDITIONS, underlyingPricePaise: 950_000 },
      NOW,
    )
    const higher = priceOptionContract(
      contract,
      { ...CONDITIONS, underlyingPricePaise: 1_100_000 },
      NOW,
    )

    expect(higher.valuation.theoretical.theoreticalPricePaise).toBeGreaterThan(
      lower.valuation.theoretical.theoreticalPricePaise,
    )
  })

  it('recalculates premium when volatility changes', () => {
    const low = priceOptionContract(
      contract,
      { ...CONDITIONS, annualizedVolatility: 0.1 },
      NOW,
    )
    const high = priceOptionContract(
      contract,
      { ...CONDITIONS, annualizedVolatility: 0.5 },
      NOW,
    )

    expect(high.valuation.theoretical.theoreticalPricePaise).toBeGreaterThan(
      low.valuation.theoretical.theoreticalPricePaise,
    )
  })

  it('reduces time to expiry as the simulation advances', () => {
    const later = NOW + 60
    const first = priceOptionContract(contract, CONDITIONS, NOW)
    const second = priceOptionContract(contract, CONDITIONS, later)

    expect(second.timeToExpiryYears).toBeLessThan(first.timeToExpiryYears)
  })

  it('marks the contract expired at the expiry tick and returns intrinsic value', () => {
    const expiryTick = tickToParts(
      makeTick(2026, 1, 15, 15, 30),
    )
    const atExpiry = makeTick(
      expiryTick.year,
      expiryTick.month,
      expiryTick.day,
      expiryTick.hour,
      expiryTick.minute,
    )
    const quote = priceOptionContract(
      contract,
      { ...CONDITIONS, underlyingPricePaise: 1_100_000 },
      atExpiry,
    )

    expect(quote.status).toBe('expired')
    expect(quote.timeToExpiryYears).toBe(0)
    expect(quote.valuation.theoretical.theoreticalPricePaise).toBe(100_000)
    expect(quote.bidPricePaise).toBeNull()
    expect(quote.askPricePaise).toBeNull()
  })

  it('keeps an expired contract at intrinsic value after expiry', () => {
    const afterExpiry = makeTick(2026, 1, 16, 10, 0)
    const quote = priceOptionContract(
      contract,
      { ...CONDITIONS, underlyingPricePaise: 900_000 },
      afterExpiry,
    )

    expect(quote.status).toBe('expired')
    expect(quote.valuation.theoretical.theoreticalPricePaise).toBe(0)
  })

  it('supports put contracts', () => {
    const put = createOptionContract(
      {
        underlyingStockId: 2,
        optionType: 'PE',
        strikePricePaise: 1_000_000,
        expiryDayIndex: EXPIRY_DAY,
        lotSize: 25,
      },
      { calendarSeed: SEED, nowTick: NOW },
    )
    const quote = priceOptionContract(put, CONDITIONS, NOW)

    expect(quote.optionType).toBe('PE')
    expect(quote.valuation.greeks.delta).toBeLessThan(0)
  })

  it('prices a list of contracts using the same conditions', () => {
    const put = createOptionContract(
      {
        underlyingStockId: 2,
        optionType: 'PE',
        strikePricePaise: 1_000_000,
        expiryDayIndex: EXPIRY_DAY,
        lotSize: 25,
      },
      { calendarSeed: SEED, nowTick: NOW },
    )

    const quotes = priceOptionContracts([contract, put], CONDITIONS, NOW)

    expect(quotes).toHaveLength(2)
    expect(quotes.map((quote) => quote.optionType)).toEqual(['CE', 'PE'])
  })

  it('produces deterministic executable quotes and widens spreads away from ATM', () => {
    const first = priceOptionContract(contract, CONDITIONS, NOW)
    const repeated = priceOptionContract(contract, CONDITIONS, NOW)
    const farOtm = priceOptionContract(
      contract,
      { ...CONDITIONS, underlyingPricePaise: 1_500_000 },
      NOW,
    )
    expect(first.bidPricePaise).toBe(repeated.bidPricePaise)
    expect(first.askPricePaise).toBe(repeated.askPricePaise)
    expect(farOtm.spreadPaise).toBeGreaterThan(first.spreadPaise!)
  })

  it('rejects a non-positive underlying price', () => {
    expect(() =>
      priceOptionContract(
        contract,
        { ...CONDITIONS, underlyingPricePaise: 0 },
        NOW,
      ),
    ).toThrow(/Underlying price/)
  })

  it('rejects invalid annualized volatility', () => {
    expect(() =>
      priceOptionContract(
        contract,
        { ...CONDITIONS, annualizedVolatility: 0 },
        NOW,
      ),
    ).toThrow(/Annualized volatility/)
  })

  it('rejects a negative risk-free rate', () => {
    expect(() =>
      priceOptionContract(
        contract,
        { ...CONDITIONS, riskFreeRate: -0.01 },
        NOW,
      ),
    ).toThrow(/Risk-free rate/)
  })

  it('rejects a non-integer current tick', () => {
    expect(() => priceOptionContract(contract, CONDITIONS, NOW + 0.5)).toThrow(/tick/)
  })
})
