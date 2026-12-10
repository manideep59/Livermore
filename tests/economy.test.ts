import { describe, expect, it } from 'vitest'
import { createInitialGameState, assertValidGameState } from '../src/engine/state'
import { generateStocks } from '../src/engine/market/generator'
import { processEconomicDay, processEconomicMinute, updateEconomicSettings } from '../src/engine/economy/engine'
import { runEconomicScenario } from '../src/engine/economy/scenario'
import { makeTick } from '../src/engine/clock'

describe('economic simulation', () => {
  it('creates a deterministic 60-company universe with the top 30 ordered by market capitalisation', () => {
    const a = generateStocks('economy-60', 60)
    const b = generateStocks('economy-60', 60)
    expect(a).toEqual(b)
    expect(a).toHaveLength(60)
    expect(a[0].marketCapCr).toBeGreaterThanOrEqual(a[29].marketCapCr)
    expect(a[29].marketCapCr).toBeGreaterThanOrEqual(a[30].marketCapCr)
  })

  it('creates a complete economic state matching the stock universe', () => {
    const game = createInitialGameState('economic-state', { stockCount: 60 })
    expect(game.economic?.companies).toHaveLength(60)
    expect(game.economic?.profiles.filter((profile) => profile.tier === 'primary')).toHaveLength(30)
    expect(game.economic?.profiles.filter((profile) => profile.tier === 'extended')).toHaveLength(30)
    expect(game.economic?.relationships.length).toBeGreaterThan(100)
    expect(() => assertValidGameState(game)).not.toThrow()
  })

  it('keeps Classic mode free of economic price modulation', () => {
    const game = createInitialGameState('classic-mode', { stockCount: 60 })
    const state = game.economic!
    const next = processEconomicDay(state, makeTick(2026, 1, 6, 0, 0))
    expect(next.marketDriftByStock).toEqual({})
    expect(next.lastProcessedDay).toBeGreaterThan(state.lastProcessedDay)
  })

  it('updates the economy deterministically in Economic mode', () => {
    const game = createInitialGameState('economic-determinism', { stockCount: 60 })
    const initial = updateEconomicSettings(game.economic!, { mode: 'economic' })
    const tick = makeTick(2026, 1, 6, 0, 0)
    expect(processEconomicDay(initial, tick)).toEqual(processEconomicDay(initial, tick))
  })


  it('separates immediate announcement reaction from delayed operating impact', () => {
    const game = createInitialGameState('event-lifecycle', { stockCount: 60 })
    const initial = updateEconomicSettings(game.economic!, { mode: 'economic' })
    const tick = makeTick(2026, 1, 6, 0, 0)
    const event = {
      id: 'EV-LIFECYCLE', type: 'factory-disruption' as const, category: 'industry' as const,
      title: 'Supplier disruption', description: 'A supplier outage', occurredAt: tick,
      announcedAt: tick, effectiveAt: tick + 10, severity: .8, credibility: .9,
      affectedCompanyIds: [0], status: 'occurred' as const, impactApplied: false,
      announcementImpactApplied: false, resolvedAt: tick + 1440, metadata: {},
    }
    const announced = processEconomicMinute({ ...initial, events: [event] }, tick)
    expect(announced.events[0].announcementImpactApplied).toBe(true)
    expect(announced.marketDriftByStock['0']).toBeLessThan(0)
    const impacted = processEconomicMinute(announced, tick + 10)
    expect(impacted.events[0].impactApplied).toBe(true)
    expect(impacted.impacts.some((impact) => impact.eventId === event.id)).toBe(true)
  })


  it('does not replay missed news after news generation is re-enabled', () => {
    const game = createInitialGameState('news-toggle', { stockCount: 60 })
    const initial = updateEconomicSettings(game.economic!, { mode: 'economic', newsEnabled: false })
    const tick = makeTick(2026, 1, 6, 0, 0)
    const event = {
      id: 'EV-NO-NEWS', type: 'new-contract' as const, category: 'corporate' as const,
      title: 'Contract awarded', description: 'A new contract', occurredAt: tick,
      announcedAt: tick, effectiveAt: tick + 10, severity: .8, credibility: .9,
      affectedCompanyIds: [0], status: 'occurred' as const, impactApplied: false,
      announcementImpactApplied: false, metadata: {},
    }
    const suppressed = processEconomicMinute({ ...initial, events: [event] }, tick)
    const enabled = updateEconomicSettings(suppressed, { newsEnabled: true })
    const after = processEconomicMinute(enabled, tick + 1)
    expect(after.news).toHaveLength(0)
    expect(after.events[0].announcementImpactApplied).toBe(true)
  })

  it('propagates a supplier interruption into customer production', () => {
    const game = createInitialGameState('supply-propagation', { stockCount: 60 })
    const initial = updateEconomicSettings(game.economic!, { mode: 'economic' })
    const relationship = initial.relationships[0]
    const before = initial.companies[relationship.customerId].production
    const disrupted = { ...initial, relationships: initial.relationships.map((edge, index) => index === 0 ? { ...edge, active: false } : edge) }
    const after = processEconomicDay(disrupted, makeTick(2026, 1, 6, 0, 0))
    expect(after.companies[relationship.customerId].production).toBeLessThanOrEqual(before)
  })

  it('runs scenarios without mutating the source save', () => {
    const game = createInitialGameState('scenario-isolation', { stockCount: 60 })
    const source = updateEconomicSettings(game.economic!, { mode: 'economic' })
    const before = JSON.stringify(source)
    const result = runEconomicScenario(source, { type: 'repo-shock', basisPoints: 50 }, makeTick(2026, 1, 6, 0, 0))
    expect(JSON.stringify(source)).toBe(before)
    expect(result.state.world.repoRate).toBeGreaterThan(source.world.repoRate)
    expect(result.affectedCompanyIds.length).toBeGreaterThan(0)
  })
})

