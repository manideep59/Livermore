import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../src/engine/state'
import { createSimulationController, advanceControllerByMinutes } from '../src/engine/controller'
import { makeTick, nextMarketOpen } from '../src/engine/clock'
import { selectMarketAnalytics, selectStockCandles } from '../src/features/dashboard/marketAnalytics'

describe('market analytics selectors', () => {
  it('derives benchmark, breadth and sector coverage from the controller', () => {
    const state = createSimulationController(createInitialGameState('analytics-seed', { stockCount: 30 }))
    const analytics = selectMarketAnalytics(state)
    expect(analytics.stocks).toHaveLength(30)
    expect(analytics.benchmarkValue).toBeCloseTo(1000, 8)
    expect(analytics.advancers + analytics.decliners + analytics.unchanged).toBe(30)
    expect(analytics.sectors.reduce((sum, sector) => sum + sector.constituents, 0)).toBe(30)
  })

  it('ranks daily movers and active stocks using actual quote and candle data', () => {
    const game = createInitialGameState('analytics-volume', {
      stockCount: 30,
      startTick: makeTick(2026, 1, 5, 9, 14),
    })
    const initial = createSimulationController(game)
    const open = nextMarketOpen(game.tick, game.calendarSeed)
    const advanced = advanceControllerByMinutes(initial, open - game.tick + 8)
    const analytics = selectMarketAnalytics(advanced)
    expect(analytics.topGainers).toHaveLength(5)
    expect(analytics.topDecliners).toHaveLength(5)
    expect(analytics.mostActive).toHaveLength(5)
    expect(analytics.totalVolume).toBeGreaterThan(0)
    expect(analytics.benchmarkHistory.length).toBeGreaterThan(0)
    expect(analytics.mostActive[0].dayVolume).toBeGreaterThanOrEqual(analytics.mostActive[4].dayVolume)
  })

  it('returns recorded candles for a valid stock and rejects unknown stocks', () => {
    const game = createInitialGameState('analytics-candles', { stockCount: 30 })
    const state = createSimulationController(game)
    expect(selectStockCandles(state, 0)).toEqual([])
    expect(() => selectStockCandles(state, 999)).toThrow('Unknown stock ID')
  })
})
