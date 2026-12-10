import type { EconomicSimulationState } from './types'
import { processEconomicDay } from './engine'

export type EconomicScenario =
  | { type: 'repo-shock'; basisPoints: number }
  | { type: 'crude-shock'; percentage: number }
  | { type: 'supplier-disruption'; supplierId: number }
  | { type: 'demand-shock'; percentage: number; companyId?: number }
  | { type: 'currency-shock'; percentage: number }

export interface ScenarioResult {
  scenario: EconomicScenario
  state: EconomicSimulationState
  affectedCompanyIds: number[]
  summary: string
}

/** Run a hypothetical on an isolated copy; the caller's primary save is never mutated. */
export function runEconomicScenario(
  source: EconomicSimulationState,
  scenario: EconomicScenario,
  atTick: number,
): ScenarioResult {
  const state: EconomicSimulationState = structuredClone(source)
  const affected = new Set<number>()
  let summary = ''
  switch (scenario.type) {
    case 'repo-shock': {
      const delta = scenario.basisPoints / 10_000
      state.world.repoRate = Math.max(.02, Math.min(.12, state.world.repoRate + delta))
      state.world.creditGrowth = Math.max(-.05, Math.min(.25, state.world.creditGrowth - delta * 1.5))
      for (const company of state.companies) if (state.profiles[company.companyId].revenueSensitivity.rates > .3) affected.add(company.companyId)
      summary = `Policy rate changed by ${scenario.basisPoints} basis points in the isolated scenario.`
      break
    }
    case 'crude-shock':
      state.world.crudeOil = Math.max(35, Math.min(180, state.world.crudeOil * (1 + scenario.percentage / 100)))
      for (const company of state.companies) if (state.profiles[company.companyId].costExposure.energy > .1) affected.add(company.companyId)
      summary = `Crude oil moved ${scenario.percentage}% in the isolated scenario.`
      break
    case 'supplier-disruption':
      state.relationships = state.relationships.map((edge) => {
        if (edge.supplierId !== scenario.supplierId) return edge
        affected.add(edge.customerId)
        return { ...edge, active: false }
      })
      affected.add(scenario.supplierId)
      summary = `Supplier ${scenario.supplierId} is unavailable; dependent customers are exposed.`
      break
    case 'demand-shock':
      state.world.consumerDemand = Math.max(70, Math.min(130, state.world.consumerDemand * (1 + scenario.percentage / 100)))
      for (const company of state.companies) if (scenario.companyId === undefined || scenario.companyId === company.companyId) affected.add(company.companyId)
      summary = `Consumer demand moved ${scenario.percentage}% in the isolated scenario.`
      break
    case 'currency-shock':
      state.world.currencyIndex = Math.max(75, Math.min(125, state.world.currencyIndex * (1 + scenario.percentage / 100)))
      for (const company of state.companies) if (state.profiles[company.companyId].revenueSensitivity.currency > .25 || state.profiles[company.companyId].costExposure.importedInputs > .15) affected.add(company.companyId)
      summary = `Currency index moved ${scenario.percentage}% in the isolated scenario.`
      break
  }
  const isolated = processEconomicDay({ ...state, lastProcessedDay: state.lastProcessedDay - 1 }, atTick)
  return { scenario, state: isolated, affectedCompanyIds: [...affected].sort((a, b) => a - b), summary }
}
