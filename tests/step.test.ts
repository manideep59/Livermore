
import { describe, expect, it } from 'vitest'

import {
  makeTick,
  tickToParts,
} from '../src/engine/clock'

import {
  advanceMinutes,
  advanceOneMinute,
} from '../src/engine/step'

import {
  createInitialGameState,
} from '../src/engine/state'

describe('simulation stepping', () => {
  it('advances exactly one minute', () => {
    const initial = createInitialGameState('step-test')
    const next = advanceOneMinute(initial)

    expect(next.tick).toBe(initial.tick + 1)
    expect(next.lastSessionDayIndex).toBe(0)
  })

  it('does not change prices while the market is closed', () => {
    const initial = createInitialGameState('closed-test', {
      startTick: makeTick(2026, 1, 5, 15, 30),
    })

    const next = advanceOneMinute(initial)

    expect(next.tick).toBe(initial.tick + 1)
    expect(next.quotes).toEqual(initial.quotes)
    expect(next.rngState).toBe(initial.rngState)
  })

  it('processes market minutes and updates the RNG checkpoint', () => {
    const initial = createInitialGameState('price-test')
    const next = advanceMinutes(initial, 10)

    expect(next.tick).toBe(initial.tick + 10)
    expect(next.rngState).not.toBe(initial.rngState)
    expect(next.quotes).not.toBe(initial.quotes)
  })

  it('does not process the market before its opening time', () => {
    const initial = createInitialGameState('opening-test', {
      startTick: makeTick(2026, 1, 5, 9, 14),
    })

    const next = advanceOneMinute(initial)

    expect(next.tick).toBe(makeTick(2026, 1, 5, 9, 15))
    expect(next.quotes).toEqual(initial.quotes)
    expect(next.rngState).toBe(initial.rngState)
  })

  it('opens the first session without an overnight gap', () => {
    const initial = createInitialGameState('first-session')
    const next = advanceOneMinute(initial)

    expect(next.lastSessionDayIndex).toBe(0)
    expect(next.quotes).not.toBe(initial.quotes)
  })

  it('produces the same result when advanced in batches', () => {
    const initial = createInitialGameState('batch-test')

    const oneBatch = advanceMinutes(initial, 120)

    const twoBatches = advanceMinutes(
      advanceMinutes(initial, 50),
      70,
    )

    expect(twoBatches).toEqual(oneBatch)
  })

  it('does not update prices overnight', () => {
    const initial = createInitialGameState('overnight-test', {
      startTick: makeTick(2026, 1, 5, 15, 30),
    })

    const minutesUntilNextOpen =
      makeTick(2026, 1, 6, 9, 15) - initial.tick

    const atNextOpen = advanceMinutes(
      initial,
      minutesUntilNextOpen,
    )

    expect(atNextOpen.tick).toBe(
      makeTick(2026, 1, 6, 9, 15),
    )
    expect(atNextOpen.quotes).toEqual(initial.quotes)

    const afterFirstMinute = advanceOneMinute(atNextOpen)

    expect(afterFirstMinute.lastSessionDayIndex).toBe(1)
    expect(afterFirstMinute.rngState).not.toBe(initial.rngState)
  })

  it('rejects invalid minute counts', () => {
    const initial = createInitialGameState('invalid-test')

    expect(() => advanceMinutes(initial, -1)).toThrow(RangeError)
    expect(() => advanceMinutes(initial, 1.5)).toThrow(RangeError)
    expect(() => advanceMinutes(initial, Number.MAX_SAFE_INTEGER + 1))
      .toThrow(RangeError)
  })

  it('does not modify the original state', () => {
    const initial = createInitialGameState('immutable-test')
    const original = structuredClone(initial)

    advanceMinutes(initial, 20)

    expect(initial).toEqual(original)
  })

  it('advances through a weekend without processing closed minutes', () => {
    const initial = createInitialGameState('weekend-test', {
      startTick: makeTick(2026, 1, 9, 15, 30), // Friday
    })

    const saturday = makeTick(2026, 1, 10, 12, 0)
    const afterWeekend = advanceMinutes(
      initial,
      saturday - initial.tick,
    )

    expect(tickToParts(afterWeekend.tick).weekday).toBe(5)
    expect(afterWeekend.quotes).toEqual(initial.quotes)
  })
})
