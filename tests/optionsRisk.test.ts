import { describe, expect, it } from 'vitest'
import { makeTick } from '../src/engine/clock'
import { calculateOptionsRisk, DEFAULT_OPTIONS_RISK_CONFIG, type RiskPosition } from '../src/engine/trading/optionsRisk'

const contract = { id: 'STK1-EXP20-K10000-CE', underlyingStockId: 1, optionType: 'CE' as const, strikePricePaise: 10_000, expiryDayIndex: 20, lotSize: 25 }
const atTick = makeTick(2026, 1, 5, 10, 0)
const market = [{ underlyingStockId: 1, spotPricePaise: 10_000, annualVolatility: 0.25, riskFreeRate: 0.06 }]
const short: RiskPosition = { positionId: 'p1', contract, side: 'short', lots: 1, markPremiumPaise: 500 }
const long: RiskPosition = { ...short, positionId: 'p2', side: 'long' }

describe('options SPAN-style scenario risk', () => {
  it('returns a report for an empty portfolio', () => {
    const result = calculateOptionsRisk([], [], atTick)
    expect(result.totalMarginRequiredPaise).toBe(0)
    expect(result.worstScenarioId).toBeNull()
  })
  it('calculates scenario losses and identifies the worst scenario', () => {
    const result = calculateOptionsRisk([short], market, atTick)
    expect(result.scenarioResults).toHaveLength(DEFAULT_OPTIONS_RISK_CONFIG.scenarios.length)
    expect(result.worstScenarioId).not.toBeNull()
    expect(result.scanRiskPaise).toBeGreaterThan(0)
  })
  it('adds short option minimum, concentration and exposure components', () => {
    const result = calculateOptionsRisk([short], market, atTick)
    expect(result.shortOptionMinimumPaise).toBeGreaterThan(0)
    expect(result.concentrationAddOnPaise).toBeGreaterThan(0)
    expect(result.exposureAddOnPaise).toBeGreaterThan(0)
    expect(result.totalMarginRequiredPaise).toBe(result.scanRiskPaise + result.shortOptionMinimumPaise + result.concentrationAddOnPaise + result.exposureAddOnPaise)
  })
  it('does not add short margin floors for a long-only position', () => {
    const result = calculateOptionsRisk([long], market, atTick)
    expect(result.shortOptionMinimumPaise).toBe(0)
    expect(result.concentrationAddOnPaise).toBe(0)
    expect(result.exposureAddOnPaise).toBe(0)
  })
  it('nets long and short P&L within each portfolio scenario', () => {
    const result = calculateOptionsRisk([short, long], market, atTick)
    const oneSided = calculateOptionsRisk([short], market, atTick)
    expect(result.scanRiskPaise).toBeLessThanOrEqual(oneSided.scanRiskPaise)
  })
  it('reports each position separately', () => {
    const result = calculateOptionsRisk([short, long], market, atTick)
    expect(result.positionResults.map((item) => item.positionId)).toEqual(['p1', 'p2'])
  })
  it('supports caller-supplied scenario grids and rates', () => {
    const config = { ...DEFAULT_OPTIONS_RISK_CONFIG, scenarios: [{ id: 'flat', underlyingShock: 0, volatilityShock: 0 }], shortOptionMinimumRate: 0.05 }
    const result = calculateOptionsRisk([short], market, atTick, config)
    expect(result.scenarioResults).toHaveLength(1)
    expect(result.shortOptionMinimumPaise).toBe(12_500)
  })
  it('rejects missing underlying market data', () => {
    expect(() => calculateOptionsRisk([short], [], atTick)).toThrow('Missing market data')
  })
  it('rejects invalid lots and premiums', () => {
    expect(() => calculateOptionsRisk([{ ...short, lots: 0 }], market, atTick)).toThrow('Position lots')
    expect(() => calculateOptionsRisk([{ ...short, markPremiumPaise: 0 }], market, atTick)).toThrow('Marked option premium')
  })
  it('rejects duplicate scenario IDs', () => {
    const config = { ...DEFAULT_OPTIONS_RISK_CONFIG, scenarios: [{ id: 'same', underlyingShock: 0, volatilityShock: 0 }, { id: 'same', underlyingShock: 0.1, volatilityShock: 0 }] }
    expect(() => calculateOptionsRisk([short], market, atTick, config)).toThrow('unique')
  })
  it('uses intrinsic value at expiry', () => {
    const expiryTick = makeTick(2026, 1, 20, 15, 30)
    const result = calculateOptionsRisk([short], market, expiryTick)
    expect(result.scenarioResults).toHaveLength(DEFAULT_OPTIONS_RISK_CONFIG.scenarios.length)
  })
  it('rejects invalid scenario shocks', () => {
    const config = { ...DEFAULT_OPTIONS_RISK_CONFIG, scenarios: [{ id: 'bad', underlyingShock: -1, volatilityShock: 0 }] }
    expect(() => calculateOptionsRisk([short], market, atTick, config)).toThrow('Underlying scenario shock')
  })
  it('includes gap scenarios for larger underlying moves', () => {
    const ids = DEFAULT_OPTIONS_RISK_CONFIG.scenarios.map((scenario) => scenario.id)
    expect(ids).toContain('gap-down-25-vol-up-20')
    expect(ids).toContain('gap-up-25-vol-up-20')
  })
  it('rejects duplicate position IDs', () => {
    expect(() => calculateOptionsRisk([short, { ...short }], market, atTick)).toThrow('Duplicate risk position ID')
  })
  it('rejects an excessive scenario grid', () => {
    const scenarios = Array.from({ length: 101 }, (_, index) => ({ id: `s-${index}`, underlyingShock: 0, volatilityShock: 0 }))
    expect(() => calculateOptionsRisk([short], market, atTick, { ...DEFAULT_OPTIONS_RISK_CONFIG, scenarios })).toThrow('cannot exceed 100')
  })
})
