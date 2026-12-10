
import { describe, expect, it } from 'vitest'

import {
  assertValidGameState,
  capturePriceRng,
  createInitialGameState,
  DEFAULT_START_TICK,
  restorePriceRng,
} from '../src/engine/state'

describe('game state', () => {
  it('creates the default 60-stock game', () => {
    const state = createInitialGameState('livermore-test')

    expect(state.version).toBe(1)
    expect(state.tick).toBe(DEFAULT_START_TICK)
    expect(state.stocks).toHaveLength(60)
    expect(state.quotes).toHaveLength(60)
  })

  it('is deterministic for the same seed', () => {
    expect(
      createInitialGameState('same-seed'),
    ).toEqual(
      createInitialGameState('same-seed'),
    )

    expect(
      createInitialGameState('same-seed'),
    ).not.toEqual(
      createInitialGameState('other-seed'),
    )
  })

  it('supports custom stock count and start tick', () => {
    const state = createInitialGameState(42, {
      stockCount: 10,
      startTick: 12345,
      marketContext: {
        regimeVol: 1.2,
        regimeDrift: -0.01,
      },
    })

    expect(state.stocks).toHaveLength(10)
    expect(state.tick).toBe(12345)
    expect(state.marketContext.regimeVol).toBe(1.2)
  })

  it('restores the exact RNG sequence', () => {
    const state = createInitialGameState('resume-test')
    const rng = restorePriceRng(state)

    rng.next()
    rng.next()

    const checkpoint = capturePriceRng(state, rng)

    const expected = Array.from(
      { length: 10 },
      () => rng.next(),
    )

    const restored = restorePriceRng(checkpoint)

    expect(
      Array.from({ length: 10 }, () => restored.next()),
    ).toEqual(expected)
  })

  it('supports JSON serialization and validation', () => {
    const state = createInitialGameState('json-test')

    const loaded: unknown = JSON.parse(
      JSON.stringify(state),
    )

    expect(() => assertValidGameState(loaded)).not.toThrow()
    expect(loaded).toEqual(state)
  })

  it('rejects invalid stock counts', () => {
    expect(() =>
      createInitialGameState('bad', { stockCount: 0 }),
    ).toThrow(RangeError)

    expect(() =>
      createInitialGameState('bad', { stockCount: 1.5 }),
    ).toThrow(RangeError)
  })

  it('rejects invalid saved states', () => {
    expect(() =>
      assertValidGameState({ version: 99 }),
    ).toThrow()

    expect(() =>
      assertValidGameState({}),
    ).toThrow()
  })

  it('does not share market context objects', () => {
    const a = createInitialGameState('a')
    const b = createInitialGameState('b')

    expect(a.marketContext).not.toBe(b.marketContext)

    expect(a.marketContext).toEqual({
      regimeVol: 1,
      regimeDrift: 0,
    })
  })
})
