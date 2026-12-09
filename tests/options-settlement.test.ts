import { describe, expect, it } from 'vitest'
import { makeTick, tickToParts } from '../src/engine/clock'
import { createOptionContract } from '../src/engine/options/contracts'
import {
  getOptionMoneyness,
  settleOptionPosition,
} from '../src/engine/options/settlement'

const SEED = 12345
const NOW = makeTick(2026, 1, 7, 10, 0)
const EXPIRY_DAY = tickToParts(makeTick(2026, 1, 15)).dayIndex
const EXPIRY_TICK = makeTick(2026, 1, 15, 15, 30)

function makeContract(optionType: 'CE' | 'PE') {
  return createOptionContract(
    {
      underlyingStockId: 2,
      optionType,
      strikePricePaise: 1_000_000,
      expiryDayIndex: EXPIRY_DAY,
      lotSize: 25,
    },
    { calendarSeed: SEED, nowTick: NOW },
  )
}

function settle(
  optionType: 'CE' | 'PE',
  side: 'long' | 'short',
  settlementPricePaise: number,
  settlementStyle: 'cash' | 'physical' = 'cash',
  lots = 2,
) {
  return settleOptionPosition({
    position: { contract: makeContract(optionType), side, lots },
    settlementPricePaise,
    settlementStyle,
    atTick: EXPIRY_TICK,
  })
}

describe('option expiry settlement', () => {
  it('classifies call options as ITM, ATM or OTM', () => {
    expect(getOptionMoneyness('CE', 1_100_000, 1_000_000)).toBe('ITM')
    expect(getOptionMoneyness('CE', 1_000_000, 1_000_000)).toBe('ATM')
    expect(getOptionMoneyness('CE', 900_000, 1_000_000)).toBe('OTM')
  })

  it('classifies put options as ITM, ATM or OTM', () => {
    expect(getOptionMoneyness('PE', 900_000, 1_000_000)).toBe('ITM')
    expect(getOptionMoneyness('PE', 1_000_000, 1_000_000)).toBe('ATM')
    expect(getOptionMoneyness('PE', 1_100_000, 1_000_000)).toBe('OTM')
  })

  it('cash settles a long ITM call with a credit', () => {
    const result = settle('CE', 'long', 1_100_000)

    expect(result.moneyness).toBe('ITM')
    expect(result.quantity).toBe(50)
    expect(result.cashFlowPaise).toBe(5_000_000)
    expect(result.underlyingUnitsChange).toBe(0)
    expect(result.exercised).toBe(true)
  })

  it('cash settles a short ITM call with a debit', () => {
    const result = settle('CE', 'short', 1_100_000)

    expect(result.cashFlowPaise).toBe(-5_000_000)
  })

  it('cash settles a long ITM put with a credit', () => {
    const result = settle('PE', 'long', 900_000)

    expect(result.cashFlowPaise).toBe(5_000_000)
  })

  it('cash settles a short ITM put with a debit', () => {
    const result = settle('PE', 'short', 900_000)

    expect(result.cashFlowPaise).toBe(-5_000_000)
  })

  it('does not exercise an ATM option', () => {
    const result = settle('CE', 'long', 1_000_000)

    expect(result.moneyness).toBe('ATM')
    expect(result.exercised).toBe(false)
    expect(result.cashFlowPaise).toBe(0)
  })

  it('does not exercise an OTM option', () => {
    const result = settle('CE', 'long', 900_000)

    expect(result.moneyness).toBe('OTM')
    expect(result.exercised).toBe(false)
    expect(result.cashFlowPaise).toBe(0)
  })

  it('physically settles a long ITM call by receiving shares and paying strike value', () => {
    const result = settle('CE', 'long', 1_100_000, 'physical')

    expect(result.underlyingUnitsChange).toBe(50)
    expect(result.cashFlowPaise).toBe(-50_000_000)
  })

  it('physically settles a short ITM call by delivering shares and receiving strike value', () => {
    const result = settle('CE', 'short', 1_100_000, 'physical')

    expect(result.underlyingUnitsChange).toBe(-50)
    expect(result.cashFlowPaise).toBe(50_000_000)
  })

  it('physically settles a long ITM put by delivering shares and receiving strike value', () => {
    const result = settle('PE', 'long', 900_000, 'physical')

    expect(result.underlyingUnitsChange).toBe(-50)
    expect(result.cashFlowPaise).toBe(50_000_000)
  })

  it('physically settles a short ITM put by receiving shares and paying strike value', () => {
    const result = settle('PE', 'short', 900_000, 'physical')

    expect(result.underlyingUnitsChange).toBe(50)
    expect(result.cashFlowPaise).toBe(-50_000_000)
  })

  it('requires the contract to reach expiry before settlement', () => {
    expect(() =>
      settleOptionPosition({
        position: { contract: makeContract('CE'), side: 'long', lots: 1 },
        settlementPricePaise: 1_100_000,
        settlementStyle: 'cash',
        atTick: EXPIRY_TICK - 1,
      }),
    ).toThrow(/not reached expiry/)
  })

  it('rejects an invalid settlement price', () => {
    expect(() => settle('CE', 'long', 0)).toThrow(/Settlement price/)
  })

  it('rejects zero or fractional lots', () => {
    expect(() => settle('CE', 'long', 1_100_000, 'cash', 0)).toThrow(/Lots/)
    expect(() => settle('CE', 'long', 1_100_000, 'cash', 1.5)).toThrow(/Lots/)
  })

  it('rejects an invalid settlement style', () => {
    expect(() =>
      settleOptionPosition({
        position: { contract: makeContract('CE'), side: 'long', lots: 1 },
        settlementPricePaise: 1_100_000,
        settlementStyle: 'hybrid' as 'cash',
        atTick: EXPIRY_TICK,
      }),
    ).toThrow(/Settlement style/)
  })

  it('returns zero intrinsic value for an OTM put', () => {
    const result = settle('PE', 'long', 1_100_000)

    expect(result.intrinsicValuePerUnitPaise).toBe(0)
    expect(result.cashFlowPaise).toBe(0)
  })
})
