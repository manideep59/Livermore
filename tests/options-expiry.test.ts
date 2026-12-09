import { describe, expect, it } from 'vitest'
import { isTradingDay, makeTick, tickToParts } from '../src/engine/clock'
import {
  generateOptionExpiryCalendar,
  getNextOptionExpiryDay,
  getSimulationWeekday,
  resolveExpiryTradingDay,
} from '../src/engine/options/expiry'

const SEED = 12345
const day = (year: number, month: number, date: number) =>
  tickToParts(makeTick(year, month, date)).dayIndex

const CONFIG = {
  calendarSeed: SEED,
  weeklyExpiryWeekday: 1, // Tuesday
}

describe('option expiry calendar', () => {
  it('uses Monday=0 through Sunday=6 weekday numbering', () => {
    expect(getSimulationWeekday(day(2026, 1, 5))).toBe(0)
    expect(getSimulationWeekday(day(2026, 1, 6))).toBe(1)
    expect(getSimulationWeekday(day(2026, 1, 11))).toBe(6)
  })

  it('rejects invalid weekday values', () => {
    expect(() =>
      generateOptionExpiryCalendar(day(2026, 1, 5), day(2026, 1, 31), {
        ...CONFIG,
        weeklyExpiryWeekday: 7,
      }),
    ).toThrow(/weekday/)
  })

  it('rejects an inverted date range', () => {
    expect(() =>
      generateOptionExpiryCalendar(day(2026, 1, 20), day(2026, 1, 5), CONFIG),
    ).toThrow(/before/)
  })

  it('rejects non-integer day indices', () => {
    expect(() =>
      generateOptionExpiryCalendar(1.5, 10, CONFIG),
    ).toThrow(/safe integer/)
  })

  it('generates weekly expiries on the configured weekday', () => {
    const results = generateOptionExpiryCalendar(
      day(2026, 1, 5),
      day(2026, 1, 31),
      { ...CONFIG, includeMonthlyExpiry: false },
    )

    expect(results.length).toBeGreaterThanOrEqual(3)
    for (const expiry of results) {
      expect(getSimulationWeekday(expiry.scheduledDayIndex)).toBe(1)
      expect(expiry.kind).toBe('weekly')
    }
  })

  it('keeps every actual expiry on a trading day', () => {
    const results = generateOptionExpiryCalendar(
      day(2026, 1, 1),
      day(2026, 3, 31),
      CONFIG,
    )

    // The calendar's resolver guarantees that each generated actual date
    // is the first trading day on or before its scheduled weekday.
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((item) => item.dayIndex <= item.scheduledDayIndex)).toBe(true)
    expect(results.every((item) => isTradingDay(item.dayIndex, SEED))).toBe(true)
  })

  it('marks the last scheduled weekday occurrence of a month as monthly', () => {
    const results = generateOptionExpiryCalendar(
      day(2026, 1, 1),
      day(2026, 2, 28),
      CONFIG,
    )

    const monthly = results.filter((item) => item.kind === 'monthly')
    expect(monthly.length).toBeGreaterThanOrEqual(1)

    for (const item of monthly) {
      const scheduled = tickToParts(makeTick(2026, 1, 5) + item.scheduledDayIndex * 1440)
      const nextWeek = tickToParts(makeTick(2026, 1, 5) + (item.scheduledDayIndex + 7) * 1440)
      expect(scheduled.month).not.toBe(nextWeek.month)
    }
  })

  it('can omit monthly expiry labels', () => {
    const results = generateOptionExpiryCalendar(
      day(2026, 1, 1),
      day(2026, 2, 28),
      { ...CONFIG, includeMonthlyExpiry: false },
    )

    expect(results.every((item) => item.kind === 'weekly')).toBe(true)
  })

  it('returns sorted unique actual expiry dates', () => {
    const results = generateOptionExpiryCalendar(
      day(2026, 1, 1),
      day(2026, 4, 30),
      CONFIG,
    )
    const dates = results.map((item) => item.dayIndex)

    expect(dates).toEqual([...dates].sort((a, b) => a - b))
    expect(new Set(dates).size).toBe(dates.length)
  })

  it('resolves a trading scheduled date without changing it', () => {
    const start = day(2026, 1, 5)
    const knownTradingDay = Array.from({ length: 30 }, (_, offset) => start + offset)
      .find((candidate) => isTradingDay(candidate, SEED))

    expect(knownTradingDay).toBeDefined()
    expect(resolveExpiryTradingDay(knownTradingDay!, SEED)).toBe(knownTradingDay)
  })

  it('rolls a non-trading scheduled date backwards', () => {
    const saturday = day(2026, 1, 10)
    const resolved = resolveExpiryTradingDay(saturday, SEED)

    expect(resolved).toBeLessThan(saturday)
    expect(saturday - resolved).toBeLessThanOrEqual(7)
  })

  it('finds the next configured weekly expiry', () => {
    const start = day(2026, 1, 5)
    const next = getNextOptionExpiryDay(start, CONFIG)

    expect(getSimulationWeekday(next)).toBe(1)
    expect(next).toBeGreaterThanOrEqual(start)
  })

  it('includes an expiry on the start day when it is scheduled and tradable', () => {
    const start = day(2026, 1, 6)
    const results = generateOptionExpiryCalendar(start, day(2026, 1, 20), CONFIG)

    expect(results.some((item) => item.dayIndex === start)).toBe(true)
  })
})
