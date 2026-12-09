import { describe, expect, it } from 'vitest'
import { makeTick, tickToParts } from '../src/engine/clock'
import { createOptionContract } from '../src/engine/options/contracts'
import {
  refreshOptionChainMarket,
  updateOptionChainMarket,
} from '../src/engine/options/chainMarket'

const SEED = 12345
const NOW = makeTick(2026, 1, 7, 10, 0)
const EXPIRY_DAY = tickToParts(makeTick(2026, 1, 15)).dayIndex

function makeContract(
  optionType: 'CE' | 'PE',
  strikePricePaise: number,
  stockId = 2,
) {
  return createOptionContract(
    {
      underlyingStockId: stockId,
      optionType,
      strikePricePaise,
      expiryDayIndex: EXPIRY_DAY,
      lotSize: 25,
    },
    { calendarSeed: SEED, nowTick: NOW },
  )
}

const contracts = [
  makeContract('CE', 1_000_000),
  makeContract('PE', 1_000_000),
  makeContract('CE', 1_050_000),
]

function input(overrides: Record<string, unknown> = {}) {
  return {
    contracts,
    underlyingPricesPaise: { '2': 1_050_000 },
    annualizedVolatilityByStock: { '2': 0.25 },
    riskFreeRate: 0.05,
    nowTick: NOW,
    ...overrides,
  } as Parameters<typeof updateOptionChainMarket>[0]
}

describe('option chain market updater', () => {
  it('creates a quote for every contract in the chain', () => {
    const state = updateOptionChainMarket(input())

    expect(Object.keys(state.quotesByContractId)).toHaveLength(contracts.length)
    expect(state.activeContractIds).toHaveLength(contracts.length)
    expect(state.expiredContractIds).toHaveLength(0)
  })

  it('indexes quotes by deterministic contract ID', () => {
    const state = updateOptionChainMarket(input())

    for (const contract of contracts) {
      expect(state.quotesByContractId[contract.id]?.contractId).toBe(contract.id)
    }
  })

  it('uses the correct underlying price and volatility for each stock', () => {
    const secondStockContract = makeContract('CE', 1_000_000, 7)
    const state = updateOptionChainMarket(
      input({
        contracts: [contracts[0], secondStockContract],
        underlyingPricesPaise: {
          '2': 1_050_000,
          '7': 1_100_000,
        },
        annualizedVolatilityByStock: {
          '2': 0.2,
          '7': 0.4,
        },
      }),
    )

    expect(state.quotesByContractId[secondStockContract.id]?.underlyingPricePaise).toBe(
      1_100_000,
    )
  })

  it('marks CE and PE contracts in the active list', () => {
    const state = updateOptionChainMarket(input())

    expect(state.activeContractIds).toContain(contracts[0].id)
    expect(state.activeContractIds).toContain(contracts[1].id)
  })

  it('refreshes premiums when underlying prices change', () => {
    const first = updateOptionChainMarket(input())
    const second = updateOptionChainMarket(
      input({
        underlyingPricesPaise: { '2': 1_150_000 },
        nowTick: NOW + 1,
      }),
    )

    expect(
      second.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise,
    ).toBeGreaterThan(
      first.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise,
    )
  })

  it('refreshes premiums when volatility changes', () => {
    const first = updateOptionChainMarket(input())
    const second = updateOptionChainMarket(
      input({
        annualizedVolatilityByStock: { '2': 0.5 },
        nowTick: NOW + 1,
      }),
    )

    expect(
      second.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise,
    ).toBeGreaterThan(
      first.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise,
    )
  })

  it('records the simulation tick for the market snapshot', () => {
    const state = updateOptionChainMarket(input())

    expect(state.observedAtTick).toBe(NOW)
    expect(state.quotesByContractId[contracts[0].id].observedAtTick).toBe(NOW)
  })

  it('separates expired contracts from active contracts', () => {
    const expiryTick = makeTick(2026, 1, 15, 15, 30)
    const state = updateOptionChainMarket(input({ nowTick: expiryTick }))

    expect(state.activeContractIds).toHaveLength(0)
    expect(state.expiredContractIds).toHaveLength(contracts.length)
    expect(state.expiredContractIds).toContain(contracts[0].id)
  })

  it('keeps expired contracts in the quote snapshot at intrinsic value', () => {
    const expiryTick = makeTick(2026, 1, 15, 15, 30)
    const state = updateOptionChainMarket(
      input({
        nowTick: expiryTick,
        underlyingPricesPaise: { '2': 1_100_000 },
      }),
    )

    expect(
      state.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise,
    ).toBe(100_000)
  })

  it('rejects a missing underlying price', () => {
    expect(() =>
      updateOptionChainMarket(input({ underlyingPricesPaise: {} })),
    ).toThrow(/Missing underlying price/)
  })

  it('rejects missing volatility for an underlying', () => {
    expect(() =>
      updateOptionChainMarket(input({ annualizedVolatilityByStock: {} })),
    ).toThrow(/Missing annualized volatility/)
  })

  it('rejects a negative risk-free rate', () => {
    expect(() =>
      updateOptionChainMarket(input({ riskFreeRate: -0.01 })),
    ).toThrow(/Risk-free rate/)
  })

  it('rejects duplicate contract IDs', () => {
    expect(() =>
      updateOptionChainMarket(input({ contracts: [contracts[0], contracts[0]] })),
    ).toThrow(/Duplicate option contract ID/)
  })

  it('refreshes an existing snapshot without mutating the previous snapshot', () => {
    const first = updateOptionChainMarket(input())
    const firstPremium =
      first.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise

    const refreshed = refreshOptionChainMarket(first, {
      contracts,
      underlyingPricesPaise: { '2': 1_100_000 },
      annualizedVolatilityByStock: { '2': 0.25 },
      riskFreeRate: 0.05,
      nowTick: NOW + 5,
    })

    expect(first.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise)
      .toBe(firstPremium)
    expect(refreshed.observedAtTick).toBe(NOW + 5)
    expect(
      refreshed.quotesByContractId[contracts[0].id].valuation.theoretical.theoreticalPricePaise,
    ).not.toBe(firstPremium)
  })
})
