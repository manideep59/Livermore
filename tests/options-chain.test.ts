import { describe, expect, it } from 'vitest'
import { makeTick, tickToParts } from '../src/engine/clock'
import { generateOptionExpiryCalendar } from '../src/engine/options/expiry'
import {
  generateOptionChain,
  getContractsForExpiry,
  getStrikePair,
} from '../src/engine/options/chain'

const SEED = 12345
const NOW = makeTick(2026, 1, 7, 10, 0)
const startDay = tickToParts(NOW).dayIndex
const expiryCalendar = generateOptionExpiryCalendar(
  startDay,
  tickToParts(makeTick(2026, 2, 28)).dayIndex,
  { calendarSeed: SEED, weeklyExpiryWeekday: 1 },
)
const EXPIRIES = expiryCalendar.slice(0, 2)

function makeChain(overrides: Record<string, unknown> = {}) {
  return generateOptionChain({
    calendarSeed: SEED,
    nowTick: NOW,
    underlyingStockId: 2,
    underlyingPricePaise: 1_234_000,
    strikeStepPaise: 50_000,
    strikesEachSide: 2,
    lotSize: 25,
    expiries: EXPIRIES,
    ...overrides,
  } as Parameters<typeof generateOptionChain>[0])
}

describe('option chain generator', () => {
  it('generates the expected strike ladder around the nearest ATM strike', () => {
    const chain = makeChain()

    expect(chain.atmStrikePricePaise).toBe(1_250_000)
    expect(chain.strikePricesPaise).toEqual([
      1_150_000,
      1_200_000,
      1_250_000,
      1_300_000,
      1_350_000,
    ])
  })

  it('generates both CE and PE for every strike and expiry', () => {
    const chain = makeChain()

    expect(chain.contracts).toHaveLength(5 * 2 * EXPIRIES.length)
    for (const expiry of EXPIRIES) {
      for (const strike of chain.strikePricesPaise) {
        const pair = getStrikePair(chain, strike, expiry.dayIndex)
        expect(pair.call?.optionType).toBe('CE')
        expect(pair.put?.optionType).toBe('PE')
      }
    }
  })

  it('uses deterministic contract IDs for repeated identical input', () => {
    const first = makeChain()
    const second = makeChain()

    expect(first.contracts.map((contract) => contract.id)).toEqual(
      second.contracts.map((contract) => contract.id),
    )
  })

  it('sorts expiries chronologically without mutating the input', () => {
    const reversed = [...EXPIRIES].reverse()
    const chain = makeChain({ expiries: reversed })

    expect(chain.expiries.map((expiry) => expiry.dayIndex)).toEqual(
      [...reversed].map((expiry) => expiry.dayIndex).sort((a, b) => a - b),
    )
    expect(reversed.map((expiry) => expiry.dayIndex)).toEqual(
      [...EXPIRIES].reverse().map((expiry) => expiry.dayIndex),
    )
  })

  it('returns contracts for one selected expiry', () => {
    const chain = makeChain()
    const contracts = getContractsForExpiry(chain, EXPIRIES[0].dayIndex)

    expect(contracts).toHaveLength(10)
    expect(contracts.every((contract) => contract.expiryDayIndex === EXPIRIES[0].dayIndex)).toBe(true)
  })

  it('returns the call and put for a selected strike and expiry', () => {
    const chain = makeChain()
    const pair = getStrikePair(chain, 1_250_000, EXPIRIES[0].dayIndex)

    expect(pair.call?.optionType).toBe('CE')
    expect(pair.put?.optionType).toBe('PE')
  })

  it('returns undefined when a requested strike pair does not exist', () => {
    const chain = makeChain()
    const pair = getStrikePair(chain, 9_999_999, EXPIRIES[0].dayIndex)

    expect(pair.call).toBeUndefined()
    expect(pair.put).toBeUndefined()
  })

  it('supports zero strikes on either side and generates only ATM', () => {
    const chain = makeChain({ strikesEachSide: 0 })

    expect(chain.strikePricesPaise).toEqual([1_250_000])
    expect(chain.contracts).toHaveLength(2 * EXPIRIES.length)
  })

  it('does not generate zero or negative strikes', () => {
    const chain = makeChain({
      underlyingPricePaise: 10_000,
      strikeStepPaise: 50_000,
      strikesEachSide: 2,
    })

    expect(chain.strikePricesPaise.every((strike) => strike > 0)).toBe(true)
  })

  it('rejects an invalid underlying stock ID', () => {
    expect(() => makeChain({ underlyingStockId: -1 })).toThrow(/Underlying stock ID/)
  })

  it('rejects an invalid underlying price', () => {
    expect(() => makeChain({ underlyingPricePaise: 0 })).toThrow(/Underlying price/)
  })

  it('rejects an invalid strike step', () => {
    expect(() => makeChain({ strikeStepPaise: 0 })).toThrow(/Strike step/)
  })

  it('rejects a negative or fractional strike count', () => {
    expect(() => makeChain({ strikesEachSide: -1 })).toThrow(/Strikes each side/)
    expect(() => makeChain({ strikesEachSide: 1.5 })).toThrow(/Strikes each side/)
  })

  it('rejects an invalid lot size', () => {
    expect(() => makeChain({ lotSize: 0 })).toThrow(/Lot size/)
  })

  it('requires at least one expiry', () => {
    expect(() => makeChain({ expiries: [] })).toThrow(/At least one/)
  })

  it('rejects duplicate expiry dates', () => {
    expect(() =>
      makeChain({ expiries: [EXPIRIES[0], EXPIRIES[0]] }),
    ).toThrow(/duplicate expiry/)
  })

  it('rejects an expiry that is already in the past', () => {
    const pastExpiry = {
      dayIndex: startDay - 1,
      kind: 'weekly' as const,
      scheduledDayIndex: startDay - 1,
    }

    expect(() => makeChain({ expiries: [pastExpiry] })).toThrow(/past/)
  })
})
