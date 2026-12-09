import { describe, expect, it } from 'vitest'
import { makeTick, tickToParts } from '../src/engine/clock'
import {
  createOptionContract,
  getOptionExpiryTick,
  getOptionQuantity,
  isOptionExpired,
  makeOptionContractId,
  validateOptionContract,
} from '../src/engine/options/contracts'

const SEED = 12345
const NOW = makeTick(2026, 1, 7, 10, 0)
const EXPIRY_DAY = tickToParts(makeTick(2026, 1, 15)).dayIndex

const BASE = {
  underlyingStockId: 3,
  optionType: 'CE' as const,
  strikePricePaise: 125_000,
  expiryDayIndex: EXPIRY_DAY,
  lotSize: 25,
}

describe('option contract fundamentals', () => {
  it('creates a valid call option contract', () => {
    const contract = createOptionContract(BASE, { calendarSeed: SEED, nowTick: NOW })

    expect(contract).toEqual({
      ...BASE,
      id: makeOptionContractId(BASE),
    })
  })

  it('creates a valid put option contract', () => {
    const contract = createOptionContract(
      { ...BASE, optionType: 'PE' },
      { calendarSeed: SEED, nowTick: NOW },
    )

    expect(contract.optionType).toBe('PE')
    expect(contract.id).toContain('-PE')
  })

  it('generates different IDs for different contract dimensions', () => {
    const original = makeOptionContractId(BASE)

    expect(makeOptionContractId({ ...BASE, optionType: 'PE' })).not.toBe(original)
    expect(makeOptionContractId({ ...BASE, strikePricePaise: 130_000 })).not.toBe(original)
    expect(makeOptionContractId({ ...BASE, expiryDayIndex: EXPIRY_DAY + 1 })).not.toBe(original)
    expect(makeOptionContractId({ ...BASE, underlyingStockId: 4 })).not.toBe(original)
  })

  it('rejects a negative or fractional underlying stock ID', () => {
    expect(() =>
      createOptionContract(
        { ...BASE, underlyingStockId: -1 },
        { calendarSeed: SEED, nowTick: NOW },
      ),
    ).toThrow(/Underlying stock ID/)

    expect(() =>
      createOptionContract(
        { ...BASE, underlyingStockId: 1.5 },
        { calendarSeed: SEED, nowTick: NOW },
      ),
    ).toThrow(/Underlying stock ID/)
  })

  it('rejects an unsupported option type', () => {
    expect(() =>
      createOptionContract(
        { ...BASE, optionType: 'FUT' as 'CE' },
        { calendarSeed: SEED, nowTick: NOW },
      ),
    ).toThrow(/Option type/)
  })

  it('rejects zero, negative or fractional strike prices', () => {
    for (const strikePricePaise of [0, -100, 100.5]) {
      expect(() =>
        createOptionContract(
          { ...BASE, strikePricePaise },
          { calendarSeed: SEED, nowTick: NOW },
        ),
      ).toThrow(/Strike price/)
    }
  })

  it('rejects zero, negative or fractional lot sizes', () => {
    for (const lotSize of [0, -1, 2.5]) {
      expect(() =>
        createOptionContract(
          { ...BASE, lotSize },
          { calendarSeed: SEED, nowTick: NOW },
        ),
      ).toThrow(/Lot size/)
    }
  })

  it('rejects an expiry date before the current simulated date', () => {
    const yesterday = tickToParts(makeTick(2026, 1, 6)).dayIndex

    expect(() =>
      createOptionContract(
        { ...BASE, expiryDayIndex: yesterday },
        { calendarSeed: SEED, nowTick: NOW },
      ),
    ).toThrow(/past/)
  })

  it('rejects an expiry date that is not a trading day', () => {
    const saturday = tickToParts(makeTick(2026, 1, 10)).dayIndex

    expect(() =>
      createOptionContract(
        { ...BASE, expiryDayIndex: saturday },
        { calendarSeed: SEED, nowTick: NOW },
      ),
    ).toThrow(/trading day/)
  })

  it('rejects a fixed market holiday as expiry', () => {
    const republicDay = tickToParts(makeTick(2026, 1, 26)).dayIndex

    expect(() =>
      createOptionContract(
        { ...BASE, expiryDayIndex: republicDay },
        { calendarSeed: SEED, nowTick: NOW },
      ),
    ).toThrow(/trading day/)
  })

  it('allows an expiry on the current trading day before market close', () => {
    const today = tickToParts(NOW).dayIndex
    const contract = createOptionContract(
      { ...BASE, expiryDayIndex: today },
      { calendarSeed: SEED, nowTick: NOW },
    )

    expect(contract.expiryDayIndex).toBe(today)
  })

  it('rejects a contract when the current day has reached expiry market close', () => {
    const today = tickToParts(NOW).dayIndex
    const afterClose = makeTick(2026, 1, 7, 15, 30)

    expect(() =>
      createOptionContract(
        { ...BASE, expiryDayIndex: today },
        { calendarSeed: SEED, nowTick: afterClose },
      ),
    ).toThrow(/already expired/)
  })

  it('calculates expiry at 15:30 on the expiry day', () => {
    const expiryTick = getOptionExpiryTick({ expiryDayIndex: EXPIRY_DAY })

    expect(tickToParts(expiryTick)).toMatchObject({
      year: 2026,
      month: 1,
      day: 15,
      hour: 15,
      minute: 30,
    })
  })

  it('treats the contract as active before expiry and expired at expiry', () => {
    const contract = createOptionContract(BASE, { calendarSeed: SEED, nowTick: NOW })
    const expiryTick = getOptionExpiryTick(contract)

    expect(isOptionExpired(contract, expiryTick - 1)).toBe(false)
    expect(isOptionExpired(contract, expiryTick)).toBe(true)
    expect(isOptionExpired(contract, expiryTick + 1)).toBe(true)
  })

  it('converts lots into underlying-unit quantity', () => {
    expect(getOptionQuantity(1, 25)).toBe(25)
    expect(getOptionQuantity(3, 25)).toBe(75)
  })

  it('rejects invalid lots and lot sizes during quantity conversion', () => {
    expect(() => getOptionQuantity(0, 25)).toThrow(/Lots/)
    expect(() => getOptionQuantity(1.5, 25)).toThrow(/Lots/)
    expect(() => getOptionQuantity(1, 0)).toThrow(/Lot size/)
    expect(() => getOptionQuantity(Number.MAX_SAFE_INTEGER, 2)).toThrow(/safe integer/)
  })

  it('returns validation errors for a mismatched contract ID', () => {
    const contract = {
      ...BASE,
      id: 'wrong-id',
    }

    expect(
      validateOptionContract(contract, { calendarSeed: SEED, nowTick: NOW }),
    ).toContain('Contract ID does not match its contract details')
  })
})
