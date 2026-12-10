import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../src/engine/state'
import { createSimulationController, advanceControllerByMinutes } from '../src/engine/controller'
import { selectLivermore30 } from '../src/features/dashboard/marketSelectors'
import { makeTick, nextMarketOpen } from '../src/engine/clock'

describe('Livermore 30 market selectors', () => {
  it('creates a stable 30-company equal-weighted benchmark at its base value', () => {
    const state = createSimulationController(createInitialGameState('selector-test', { stockCount: 30 }))
    const market = selectLivermore30(state)
    expect(state.game.stocks).toHaveLength(30)
    expect(market.value).toBeCloseTo(1000, 8)
    expect(market.advancers + market.decliners + market.unchanged).toBe(30)
  })

  it('ranks movers from actual simulated quotes', () => {
    const state = createSimulationController(createInitialGameState('selector-movers', { stockCount: 30 }))
    const market = selectLivermore30(state)
    expect(market.topGainers).toHaveLength(5)
    expect(market.topDecliners).toHaveLength(5)
    expect(market.mostActive).toHaveLength(5)
    expect(market.movers.every((item) => Number.isFinite(item.changePercent))).toBe(true)
  })

  it('builds benchmark history from engine-recorded market candles', () => {
    const game = createInitialGameState('selector-history', { stockCount: 30, startTick: makeTick(2026, 1, 5, 9, 14) })
    const state = createSimulationController(game)
    const openTick = nextMarketOpen(game.tick, game.calendarSeed)
    const atOpen = advanceControllerByMinutes(state, openTick - game.tick)
    const advanced = advanceControllerByMinutes(atOpen, 3)
    const market = selectLivermore30(advanced)
    expect(market.history.length).toBeGreaterThan(0)
    expect(market.history[0].tick).toBeLessThanOrEqual(advanced.game.tick)
  })
})
