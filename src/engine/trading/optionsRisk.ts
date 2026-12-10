/**
 * Configurable SPAN-style scenario risk model for Livermore.
 * Educational simulation only; NOT an NSE/clearing-corporation margin replica.
 * All monetary inputs/outputs are integer paise. Scenario P&L uses Black-Scholes.
 */
import type { Tick } from '../clock'
import { MINUTES_PER_DAY } from '../clock'
import { getOptionExpiryTick, type OptionContract } from '../options/contracts'
import { calculateBlackScholes } from '../options/pricing'

export interface RiskPosition {
  positionId: string
  contract: OptionContract
  side: 'long' | 'short'
  lots: number
  markPremiumPaise: number
}

export interface UnderlyingRiskMarket {
  underlyingStockId: number
  spotPricePaise: number
  annualVolatility: number
  riskFreeRate?: number
}

export interface RiskScenario {
  id: string
  /** Underlying price change, e.g. -0.10 = -10%. */
  underlyingShock: number
  /** Absolute volatility change, e.g. 0.05 = +5 volatility points. */
  volatilityShock: number
}

export interface OptionsRiskConfig {
  scenarios: RiskScenario[]
  /** Minimum margin floor on short option underlying notional. */
  shortOptionMinimumRate: number
  /** Extra concentration add-on on short underlying notional. */
  concentrationRate: number
  /** Extra exposure add-on on short option market value. */
  exposureRate: number
  /** Minimum margin for each short position, as paise. */
  minimumShortPositionMarginPaise: number
}

export interface ScenarioRiskResult {
  scenarioId: string
  portfolioPnlPaise: number
  lossPaise: number
}

export interface PositionRiskResult {
  positionId: string
  contractId: string
  side: 'long' | 'short'
  quantity: number
  currentMarketValuePaise: number
  worstScenarioLossPaise: number
}

export interface OptionsRiskReport {
  scanRiskPaise: number
  shortOptionMinimumPaise: number
  concentrationAddOnPaise: number
  exposureAddOnPaise: number
  totalMarginRequiredPaise: number
  scenarioResults: ScenarioRiskResult[]
  positionResults: PositionRiskResult[]
  worstScenarioId: string | null
  shortOptionMarketValuePaise: number
  shortUnderlyingNotionalPaise: number
}

export const DEFAULT_OPTIONS_RISK_CONFIG: OptionsRiskConfig = {
  scenarios: [
    { id: 'gap-down-25-vol-up-20', underlyingShock: -0.25, volatilityShock: 0.20 },
    { id: 'gap-down-20-vol-up-15', underlyingShock: -0.20, volatilityShock: 0.15 },
    { id: 'down-15-vol-up-15', underlyingShock: -0.15, volatilityShock: 0.15 },
    { id: 'down-10-vol-up-10', underlyingShock: -0.10, volatilityShock: 0.10 },
    { id: 'down-10-vol-down-10', underlyingShock: -0.10, volatilityShock: -0.10 },
    { id: 'down-5-vol-up-5', underlyingShock: -0.05, volatilityShock: 0.05 },
    { id: 'down-5-vol-down-5', underlyingShock: -0.05, volatilityShock: -0.05 },
    { id: 'unchanged-vol-up-10', underlyingShock: 0, volatilityShock: 0.10 },
    { id: 'unchanged-vol-down-10', underlyingShock: 0, volatilityShock: -0.10 },
    { id: 'up-5-vol-up-5', underlyingShock: 0.05, volatilityShock: 0.05 },
    { id: 'up-5-vol-down-5', underlyingShock: 0.05, volatilityShock: -0.05 },
    { id: 'up-10-vol-up-10', underlyingShock: 0.10, volatilityShock: 0.10 },
    { id: 'up-15-vol-up-15', underlyingShock: 0.15, volatilityShock: 0.15 },
    { id: 'gap-up-20-vol-up-20', underlyingShock: 0.20, volatilityShock: 0.20 },
    { id: 'gap-up-25-vol-up-20', underlyingShock: 0.25, volatilityShock: 0.20 },
    { id: 'up-10-vol-down-10', underlyingShock: 0.10, volatilityShock: -0.10 },
  ],
  shortOptionMinimumRate: 0.03,
  concentrationRate: 0.01,
  exposureRate: 0.02,
  minimumShortPositionMarginPaise: 5_000,
}

function assertFiniteRate(value: number, label: string, allowNegative = false): void {
  if (!Number.isFinite(value) || (allowNegative ? value < -1 : value < 0) || value > 5) {
    throw new Error(`${label} must be a valid rate`)
  }
}
function safeInteger(value: number, label: string, allowZero = false): void {
  if (!Number.isSafeInteger(value) || (allowZero ? value < 0 : value <= 0)) {
    throw new Error(`${label} must be a ${allowZero ? 'non-negative' : 'positive'} safe integer`)
  }
}
function checkedRound(value: number, label: string): number {
  const rounded = Math.ceil(value)
  if (!Number.isSafeInteger(rounded) || rounded < 0) throw new Error(`${label} exceeds safe integer limits`)
  return rounded
}
function validateConfig(config: OptionsRiskConfig): void {
  if (!Array.isArray(config.scenarios) || !config.scenarios.length) throw new Error('At least one risk scenario is required')
  if (config.scenarios.length > 100) throw new Error('Risk scenario grid cannot exceed 100 scenarios')
  const ids = new Set<string>()
  for (const scenario of config.scenarios) {
    if (!scenario.id.trim() || ids.has(scenario.id)) throw new Error('Scenario IDs must be non-empty and unique')
    ids.add(scenario.id)
    if (!Number.isFinite(scenario.underlyingShock) || scenario.underlyingShock <= -1 || scenario.underlyingShock > 5) throw new Error('Underlying scenario shock must be greater than -100% and no more than 500%')
    if (!Number.isFinite(scenario.volatilityShock) || scenario.volatilityShock < -1 || scenario.volatilityShock > 5) throw new Error('Volatility scenario shock must be between -100 and +500 percentage points')
  }
  assertFiniteRate(config.shortOptionMinimumRate, 'Short option minimum rate')
  assertFiniteRate(config.concentrationRate, 'Concentration rate')
  assertFiniteRate(config.exposureRate, 'Exposure rate')
  safeInteger(config.minimumShortPositionMarginPaise, 'Minimum short position margin', true)
}

/** Calculates portfolio stress loss and configurable add-ons for open positions. */
export function calculateOptionsRisk(
  positions: RiskPosition[],
  markets: UnderlyingRiskMarket[],
  atTick: Tick,
  config: OptionsRiskConfig = DEFAULT_OPTIONS_RISK_CONFIG,
): OptionsRiskReport {
  safeInteger(atTick, 'Risk calculation tick', true)
  validateConfig(config)
  const marketMap = new Map<number, UnderlyingRiskMarket>()
  for (const market of markets) {
    safeInteger(market.underlyingStockId, 'Underlying stock ID', true)
    safeInteger(market.spotPricePaise, 'Underlying spot price')
    assertFiniteRate(market.annualVolatility, 'Annual volatility')
    if (market.annualVolatility <= 0) throw new Error('Annual volatility must be positive')
    const rate = market.riskFreeRate ?? 0.06
    assertFiniteRate(rate, 'Risk-free rate')
    if (marketMap.has(market.underlyingStockId)) throw new Error('Duplicate underlying market data')
    marketMap.set(market.underlyingStockId, market)
  }

  const positionIds = new Set<string>()
  const prepared = positions.map((position) => {
    if (typeof position.positionId !== 'string' || !position.positionId.trim()) throw new Error('Position ID is required')
    if (positionIds.has(position.positionId)) throw new Error(`Duplicate risk position ID: ${position.positionId}`)
    positionIds.add(position.positionId)
    if (!position.contract || typeof position.contract.id !== 'string' || !position.contract.id.trim()) throw new Error('A valid option contract is required')
    if (position.contract.optionType !== 'CE' && position.contract.optionType !== 'PE') throw new Error('Option contract type must be CE or PE')
    if (position.side !== 'long' && position.side !== 'short') throw new Error('Position side must be long or short')
    safeInteger(position.lots, 'Position lots')
    safeInteger(position.markPremiumPaise, 'Marked option premium')
    safeInteger(position.contract.lotSize, 'Contract lot size')
    safeInteger(position.contract.strikePricePaise, 'Contract strike')
    safeInteger(position.contract.expiryDayIndex, 'Contract expiry day', true)
    const quantity = position.lots * position.contract.lotSize
    safeInteger(quantity, 'Position quantity')
    const market = marketMap.get(position.contract.underlyingStockId)
    if (!market) throw new Error(`Missing market data for underlying ${position.contract.underlyingStockId}`)
    const expiryTick = getOptionExpiryTick(position.contract)
    const minutesLeft = Math.max(0, expiryTick - atTick)
    const timeToExpiryYears = minutesLeft / (MINUTES_PER_DAY * 365)
    const currentValue = quantity * position.markPremiumPaise
    safeInteger(currentValue, 'Position market value', true)
    return { position, quantity, market, timeToExpiryYears, currentValue }
  })

  const scenarioResults = config.scenarios.map((scenario) => {
    let portfolioPnl = 0
    for (const item of prepared) {
      const spot = Math.max(1, item.market.spotPricePaise * (1 + scenario.underlyingShock))
      const volatility = Math.max(0.0001, item.market.annualVolatility + scenario.volatilityShock)
      const stressedPremium = calculateBlackScholes({
        optionType: item.position.contract.optionType,
        spotPricePaise: spot,
        strikePricePaise: item.position.contract.strikePricePaise,
        volatility,
        riskFreeRate: item.market.riskFreeRate ?? 0.06,
        timeToExpiryYears: item.timeToExpiryYears,
      }).theoreticalPricePaise
      const stressedValue = item.quantity * stressedPremium
      if (!Number.isFinite(stressedValue) || !Number.isSafeInteger(Math.round(stressedValue))) throw new Error('Scenario position value exceeds safe integer limits')
      const direction = item.position.side === 'long' ? 1 : -1
      portfolioPnl += direction * (stressedValue - item.currentValue)
    }
    if (!Number.isFinite(portfolioPnl) || !Number.isSafeInteger(Math.round(portfolioPnl))) throw new Error('Scenario P&L exceeds safe integer limits')
    return { scenarioId: scenario.id, portfolioPnlPaise: Math.round(portfolioPnl), lossPaise: checkedRound(Math.max(0, -portfolioPnl), 'Scenario loss') }
  })
  const worst =
  prepared.length === 0
    ? null
    : scenarioResults.reduce<ScenarioRiskResult | null>(
        (best, item) =>
          !best || item.lossPaise > best.lossPaise ? item : best,
        null,
      )
  const shortPositions = prepared.filter((item) => item.position.side === 'short')
  const shortUnderlyingNotional = shortPositions.reduce((sum, item) => {
    const next = sum + item.quantity * item.market.spotPricePaise
    if (!Number.isSafeInteger(next)) throw new Error('Short underlying notional exceeds safe integer limits')
    return next
  }, 0)
  const shortMarketValue = shortPositions.reduce((sum, item) => {
    const next = sum + item.currentValue
    if (!Number.isSafeInteger(next)) throw new Error('Short option market value exceeds safe integer limits')
    return next
  }, 0)
  if (!Number.isSafeInteger(shortUnderlyingNotional) || !Number.isSafeInteger(shortMarketValue)) throw new Error('Short exposure exceeds safe integer limits')
  const perPositionMinimum = shortPositions.length * config.minimumShortPositionMarginPaise
  if (!Number.isSafeInteger(perPositionMinimum)) throw new Error('Per-position short margin minimum exceeds safe integer limits')
  const shortOptionMinimum = Math.max(perPositionMinimum, checkedRound(shortUnderlyingNotional * config.shortOptionMinimumRate, 'Short option minimum'))
  const concentration = checkedRound(shortUnderlyingNotional * config.concentrationRate, 'Concentration add-on')
  const exposure = checkedRound(shortMarketValue * config.exposureRate, 'Exposure add-on')
  const scanRisk = worst?.lossPaise ?? 0
  const total = scanRisk + shortOptionMinimum + concentration + exposure
  safeInteger(total, 'Total margin requirement', true)

  const positionResults: PositionRiskResult[] = prepared.map((item) => {
    let worstLoss = 0
    for (const scenario of config.scenarios) {
      const stressedSpot = Math.max(1, item.market.spotPricePaise * (1 + scenario.underlyingShock))
      const stressedVol = Math.max(0.0001, item.market.annualVolatility + scenario.volatilityShock)
      const stressed = calculateBlackScholes({ optionType: item.position.contract.optionType, spotPricePaise: stressedSpot, strikePricePaise: item.position.contract.strikePricePaise, volatility: stressedVol, riskFreeRate: item.market.riskFreeRate ?? 0.06, timeToExpiryYears: item.timeToExpiryYears }).theoreticalPricePaise
      const pnl = (item.position.side === 'long' ? 1 : -1) * item.quantity * (stressed - item.position.markPremiumPaise)
      if (!Number.isFinite(pnl) || !Number.isSafeInteger(Math.round(pnl))) throw new Error('Position scenario P&L exceeds safe integer limits')
      worstLoss = Math.max(worstLoss, -pnl)
    }
    return { positionId: item.position.positionId, contractId: item.position.contract.id, side: item.position.side, quantity: item.quantity, currentMarketValuePaise: item.currentValue, worstScenarioLossPaise: checkedRound(Math.max(0, worstLoss), 'Position scenario loss') }
  })

  return {
    scanRiskPaise: scanRisk,
    shortOptionMinimumPaise: shortOptionMinimum,
    concentrationAddOnPaise: concentration,
    exposureAddOnPaise: exposure,
    totalMarginRequiredPaise: total,
    scenarioResults,
    positionResults,
    worstScenarioId: worst?.scenarioId ?? null,
    shortOptionMarketValuePaise: shortMarketValue,
    shortUnderlyingNotionalPaise: shortUnderlyingNotional,
  }
}
