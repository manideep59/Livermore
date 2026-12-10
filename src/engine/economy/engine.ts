import { tickToParts, MINUTES_PER_DAY } from '../clock'
import { Rng } from '../rng'
import type { Stock } from '../market/types'
import { createBusinessRelationships, createCompanyFinancials, createCompanyProfiles, createCompetitiveRelationships } from './companies'
import { DEFAULT_ECONOMIC_SETTINGS, type EconomicEvent, type EconomicEventType, type EconomicSimulationState, type NewsArticle, type WorldEconomy } from './types'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const round = (value: number, places = 4) => Number(value.toFixed(places))

export function createEconomicSimulation(seed: string | number, stocks: readonly Stock[], startTick: number): EconomicSimulationState {
  const day = tickToParts(startTick).dayIndex
  const profiles = createCompanyProfiles(stocks)
  const rng = new Rng(`${seed}:economic-v1`)
  const world: WorldEconomy = {
    gdpGrowth: .065, inflation: .045, repoRate: .065, liquidityIndex: 100,
    unemployment: .072, currencyIndex: 100, crudeOil: 82, industrialMetals: 100,
    consumerDemand: 100, governmentSpendingIndex: 100, policySupportIndex: 100, creditGrowth: .11, regime: 'stable-growth', lastUpdatedDay: day,
  }
  return {
    schemaVersion: 1, settings: { ...DEFAULT_ECONOMIC_SETTINGS }, world,
    profiles, companies: createCompanyFinancials(stocks, profiles, day),
    relationships: createBusinessRelationships(profiles), competitors: createCompetitiveRelationships(profiles), events: [], news: [], calendar: createInitialCalendar(stocks.length, day), impacts: [],
    marketDriftByStock: {}, announcementDriftByStock: {}, rngState: rng.getState(), lastProcessedDay: day, nextEventSequence: 1,
  }
}

function createInitialCalendar(companyCount: number, day: number) {
  return Array.from({ length: 8 }, (_, index) => {
    const scheduledDay = day + (index + 1) * 30
    const title = index % 3 === 0 ? 'Monthly inflation and economic indicators' : index % 3 === 1 ? 'Corporate quarterly earnings window' : 'Central bank policy review'
    return { id: `CAL-${scheduledDay}-${index}`, title, category: index % 3 === 2 ? 'monetary' as const : 'corporate' as const, scheduledAt: scheduledDay * MINUTES_PER_DAY + 10 * 60, affectedCompanyIds: index % 3 === 1 ? Array.from({ length: companyCount }, (_, id) => id) : [], importance: index % 3 === 1 ? 'high' as const : 'medium' as const, completed: false }
  })
}

function chooseRegime(world: WorldEconomy): WorldEconomy['regime'] {
  if (world.gdpGrowth < 0 && world.inflation > .055) return 'stagflation'
  if (world.gdpGrowth < 0) return 'recession'
  if (world.inflation > .07 && world.gdpGrowth > .045) return 'inflationary-growth'
  if (world.creditGrowth > .14 && world.liquidityIndex > 105) return 'credit-expansion'
  if (world.creditGrowth < .035 || world.liquidityIndex < 92) return 'credit-tightening'
  if (world.gdpGrowth > .07) return 'expansion'
  if (world.gdpGrowth > .025 && world.inflation < .055) return 'recovery'
  return 'stable-growth'
}

function createEvent(state: EconomicSimulationState, rng: Rng, tick: number, sequence: number): EconomicEvent | null {
  const frequency = state.settings.eventFrequency === 'quiet' ? .12 : state.settings.eventFrequency === 'active' ? .48 : .28
  if (!rng.chance(frequency)) return null
  const templates: Array<{ type: EconomicEventType; category: EconomicEvent['category']; title: string; description: string }> = [
    { type: 'factory-disruption', category: 'industry', title: 'Production disruption reported at a key supplier', description: 'An operational interruption may constrain deliveries to dependent customers.' },
    { type: 'earnings-surprise', category: 'corporate', title: 'Company results diverge from market expectations', description: 'Reported performance differs from the current analyst consensus.' },
    { type: 'commodity-shock', category: 'international', title: 'Global commodity prices move sharply', description: 'Input-cost assumptions are being reassessed across exposed industries.' },
    { type: 'new-contract', category: 'corporate', title: 'Major commercial contract announced', description: 'A new order may improve revenue visibility and capacity utilisation.' },
    { type: 'demand-shock', category: 'consumer', title: 'Demand conditions change across a key market', description: 'Companies with high exposure to the affected market may see revised forecasts.' },
    { type: 'regulatory-review', category: 'fiscal', title: 'Regulatory review announced for an industry', description: 'Compliance costs and operating requirements may change.' },
    { type: 'supply-shortage', category: 'industry', title: 'Industry-wide input shortage develops', description: 'Supply constraints may raise procurement costs and extend delivery times.' },
    { type: 'repo-change', category: 'monetary', title: 'Central bank policy rate decision', description: 'Funding costs and demand expectations may adjust across rate-sensitive sectors.' },
    { type: 'policy-incentive', category: 'fiscal', title: 'Government announces an industry incentive', description: 'Eligible businesses may receive support for investment, production or capacity expansion.' },
    { type: 'audit-investigation', category: 'corporate', title: 'Regulatory audit or investigation begins', description: 'The review may create compliance costs and uncertainty until findings are published.' },
    { type: 'labour-disruption', category: 'industry', title: 'Labour disruption affects operating capacity', description: 'Production schedules and delivery commitments may be affected.' },
    { type: 'technology-breakthrough', category: 'industry', title: 'New technology changes industry economics', description: 'Productivity, competitive positioning and investment requirements may change.' },
    { type: 'tariff-change', category: 'international', title: 'Trade tariff changes input economics', description: 'Import costs and competitive conditions may shift across exposed industries.' },
    { type: 'currency-move', category: 'international', title: 'Currency volatility changes import and export economics', description: 'Companies with foreign revenue or imported inputs may see revised margins.' },
    { type: 'environmental-disruption', category: 'environmental', title: 'Severe weather disrupts an industrial region', description: 'Facilities, transport routes and supplier deliveries may be interrupted.' },
    { type: 'merger-acquisition', category: 'corporate', title: 'Strategic merger or acquisition announced', description: 'Integration costs, financing and market concentration may alter company expectations.' },
  ]
  const regimeBoosts: EconomicEventType[] = state.world.regime === 'recession' || state.world.regime === 'credit-tightening'
    ? ['factory-disruption', 'supply-shortage', 'audit-investigation', 'demand-shock', 'regulatory-review']
    : state.world.regime === 'inflationary-growth' || state.world.regime === 'stagflation'
      ? ['commodity-shock', 'repo-change', 'tariff-change', 'currency-move']
      : state.world.regime === 'expansion' || state.world.regime === 'recovery'
        ? ['new-contract', 'technology-breakthrough', 'policy-incentive', 'merger-acquisition']
        : []
  const pool = [...templates, ...templates.filter((item) => regimeBoosts.includes(item.type))]
  const template = rng.pick(pool)
  const company = template.category === 'monetary' || template.category === 'international'
    ? null : rng.pick(state.companies)
  const companyProfile = company ? state.profiles[company.companyId] : null
  const severity = round(rng.range(.2, .85), 2)
  const delay = rng.int(30, 240)
  const announcedAt = tick + delay
  const effectiveAt = template.type === 'earnings-surprise' ? announcedAt : announcedAt + rng.int(30, 1440)
  const resolvesAt = template.type === 'factory-disruption' || template.type === 'supply-shortage' || template.type === 'environmental-disruption' || template.type === 'labour-disruption' ? tick + rng.int(5, 20) * MINUTES_PER_DAY : undefined
  return {
    id: `EV-${tick}-${sequence}`, type: template.type, category: template.category,
    title: companyProfile ? `${companyProfile.symbol}: ${template.title}` : template.title,
    description: template.description, occurredAt: tick, announcedAt,
    effectiveAt, severity, credibility: round(rng.range(.65, .98), 2),
    affectedCompanyIds: company ? [company.companyId] : state.companies.map((item) => item.companyId),
    status: 'occurred', impactApplied: false, announcementImpactApplied: false, resolvedAt: resolvesAt, metadata: { sequence },
  }
}

function applyEvent(state: EconomicSimulationState, event: EconomicEvent, tick: number): EconomicSimulationState {
  let companies = state.companies
  let impacts = state.impacts
  let relationships = state.relationships
  let world = state.world
  const eventSeverity = event.severity * event.credibility
  if (event.type === 'repo-change') world = { ...world, repoRate: clamp(world.repoRate + (eventSeverity > .5 ? -.0025 : .0025), .02, .12), creditGrowth: clamp(world.creditGrowth + (eventSeverity > .5 ? .008 : -.008), -.05, .25) }
  if (event.type === 'commodity-shock') world = { ...world, crudeOil: clamp(world.crudeOil * (1 + eventSeverity * .06), 35, 180), industrialMetals: clamp(world.industrialMetals * (1 + eventSeverity * .045), 50, 200) }
  if (event.type === 'demand-shock') world = { ...world, consumerDemand: clamp(world.consumerDemand * (1 + (eventSeverity - .45) * .08), 70, 130) }
  if (event.type === 'policy-incentive') world = { ...world, policySupportIndex: clamp(world.policySupportIndex + eventSeverity * 2, 80, 130), governmentSpendingIndex: clamp(world.governmentSpendingIndex + eventSeverity, 80, 130) }
  if (event.type === 'currency-move') world = { ...world, currencyIndex: clamp(world.currencyIndex * (1 + (eventSeverity - .5) * .03), 75, 125) }
  const affected = new Set(event.affectedCompanyIds)
  if (event.type === 'factory-disruption' || event.type === 'supply-shortage' || event.type === 'environmental-disruption' || event.type === 'labour-disruption') {
    const disrupted = event.affectedCompanyIds[0]
    relationships = relationships.map((edge) => edge.supplierId === disrupted ? { ...edge, active: false } : edge)
  }
  companies = companies.map((company) => {
    if (!affected.has(company.companyId)) return company
    const profile = state.profiles[company.companyId]
    const costDelta = event.type === 'commodity-shock' ? (profile.costExposure.energy + profile.costExposure.materials) * eventSeverity * .025 : event.type === 'factory-disruption' || event.type === 'environmental-disruption' ? eventSeverity * .06 : event.type === 'supply-shortage' || event.type === 'labour-disruption' ? eventSeverity * .045 : event.type === 'tariff-change' ? profile.costExposure.importedInputs * eventSeverity * .05 : event.type === 'policy-incentive' || event.type === 'technology-breakthrough' ? -eventSeverity * .025 : 0
    const demandDelta = event.type === 'demand-shock' ? (eventSeverity - .45) * .08 : event.type === 'new-contract' || event.type === 'policy-incentive' ? eventSeverity * .045 : event.type === 'technology-breakthrough' ? eventSeverity * .035 : 0
    const riskDelta = event.type === 'regulatory-review' || event.type === 'audit-investigation' || event.type === 'factory-disruption' || event.type === 'environmental-disruption' || event.type === 'merger-acquisition' ? eventSeverity * .025 : 0
    const revenueGrowth = clamp(company.revenueGrowth + demandDelta - costDelta * .25, -.6, .8)
    const cogsCr = company.cogsCr * (1 + costDelta)
    const revenueCr = company.revenueCr * (1 + demandDelta * .2 + (event.type === 'earnings-surprise' ? (eventSeverity - .5) * .04 : 0))
    const operatingProfitCr = revenueCr - cogsCr - company.operatingExpensesCr
    const netProfitCr = operatingProfitCr - company.interestExpenseCr
    return { ...company, revenueCr, cogsCr, operatingProfitCr, netProfitCr, revenueGrowth, demandIndex: clamp(company.demandIndex * (1 + demandDelta), 40, 180), financialHealth: clamp(company.financialHealth - riskDelta * 100 + demandDelta * 35 - costDelta * 25, 0, 100) }
  })
  impacts = [...impacts, ...event.affectedCompanyIds.map((companyId) => ({
    eventId: event.id, companyId,
    revenueGrowthDelta: event.type === 'new-contract' ? eventSeverity * .045 : event.type === 'demand-shock' ? (eventSeverity - .45) * .08 : 0,
    costDelta: event.type === 'commodity-shock' ? eventSeverity * .03 : event.type === 'supply-shortage' ? eventSeverity * .045 : 0,
    demandDelta: event.type === 'demand-shock' ? (eventSeverity - .45) * .08 : 0,
    riskDelta: event.type === 'regulatory-review' || event.type === 'factory-disruption' ? eventSeverity * .025 : 0,
    expectedReturnDelta: 0,
    explanation: `${event.title}; exposure and event credibility determine the company's estimated impact.`, appliedAt: tick,
  }))]
  return { ...state, companies, impacts: impacts.slice(-5000), relationships, world, events: state.events.map((item) => item.id === event.id ? { ...item, impactApplied: true, status: 'developing' } : item) }
}

function updateCompanies(state: EconomicSimulationState, day: number): EconomicSimulationState {
  if (!state.settings.fundamentalsEnabled) return state
  const world = state.world
  const companies = state.companies.map((company) => {
    const profile = state.profiles[company.companyId]
    const demandEffect = ((world.consumerDemand - 100) / 100) * profile.revenueSensitivity.domesticDemand
      + ((world.gdpGrowth - .065) * profile.revenueSensitivity.globalDemand)
    const rateEffect = (world.repoRate - .065) * profile.revenueSensitivity.rates
    const inputInflation = (world.inflation - .045) * (profile.costExposure.energy + profile.costExposure.materials + profile.costExposure.importedInputs)
      + (world.crudeOil / 82 - 1) * profile.costExposure.energy * .015
      + (world.industrialMetals / 100 - 1) * profile.costExposure.materials * .012
      + (world.currencyIndex / 100 - 1) * profile.costExposure.importedInputs * .01
    const revenueGrowth = clamp(company.revenueGrowth * .82 + (profile.revenueSensitivity.domesticDemand * .035 + demandEffect * .12), -.5, .7)
    const revenueCr = Math.max(1, company.revenueCr * (1 + revenueGrowth / 365))
    const cogsCr = Math.max(0, company.cogsCr * (1 + inputInflation / 365))
    const operatingProfitCr = revenueCr - cogsCr - company.operatingExpensesCr
    const interestExpenseCr = company.debtCr * Math.max(.015, world.repoRate + .01)
    const netProfitCr = operatingProfitCr - interestExpenseCr
    const capitalExpenditureCr = revenueCr * .04
    const cashFlowFromOperationsCr = netProfitCr + revenueCr * .025 - company.receivablesCr * .02 + company.payablesCr * .01
    const cashFlowFromInvestingCr = -capitalExpenditureCr
    const cashFlowFromFinancingCr = 0
    const cashCr = Math.max(0, company.cashCr + (cashFlowFromOperationsCr + cashFlowFromInvestingCr + cashFlowFromFinancingCr) / 365 - company.debtCr * Math.max(0, rateEffect) / 365)
    const retainedEarningsCr = company.retainedEarningsCr + netProfitCr / 365
    const shareholderEquityCr = Math.max(1, company.shareholderEquityCr + netProfitCr / 365)
    const totalLiabilitiesCr = company.debtCr + company.payablesCr
    const totalAssetsCr = totalLiabilitiesCr + shareholderEquityCr
    const creditRisk = clamp(company.creditRisk + rateEffect * .08 - (cashCr / Math.max(1, company.debtCr)) * .002, .01, .95)
    const financialHealth = clamp(55 + (cashCr / Math.max(1, company.debtCr + company.revenueCr * .1)) * 20 - creditRisk * 30 + (operatingProfitCr / Math.max(1, revenueCr)) * 80, 0, 100)
    const production = clamp(company.productionCapacity * (company.demandIndex / 100) * profile.capacityUtilisation, 0, company.productionCapacity * 1.05)
    return { ...company, revenueCr: round(revenueCr, 2), revenueGrowth, cogsCr: round(cogsCr, 2), operatingProfitCr: round(operatingProfitCr, 2), netProfitCr: round(netProfitCr, 2), interestExpenseCr: round(interestExpenseCr, 2), cashCr: round(cashCr, 2), capitalExpenditureCr: round(capitalExpenditureCr, 2), cashFlowFromOperationsCr: round(cashFlowFromOperationsCr, 2), cashFlowFromInvestingCr: round(cashFlowFromInvestingCr, 2), cashFlowFromFinancingCr: round(cashFlowFromFinancingCr, 2), totalAssetsCr: round(totalAssetsCr, 2), totalLiabilitiesCr: round(totalLiabilitiesCr, 2), shareholderEquityCr: round(shareholderEquityCr, 2), retainedEarningsCr: round(retainedEarningsCr, 2), production, creditRisk, financialHealth, lastUpdatedDay: day }
  })
  return { ...state, companies }
}

function propagateSupply(state: EconomicSimulationState): EconomicSimulationState {
  if (!state.settings.supplyChainEnabled) return state
  const totalLoss = new Map<number, number>()
  let frontier = new Map<number, number>()
  for (const edge of state.relationships) {
    if (edge.active) continue
    const bufferFactor = clamp(1 - edge.inventoryBufferDays / 60, .1, 1)
    const loss = edge.dependency * (1 - edge.substitutability) * bufferFactor
    frontier.set(edge.customerId, Math.min(.85, (frontier.get(edge.customerId) ?? 0) + loss))
  }
  for (let depth = 0; depth < 3 && frontier.size; depth++) {
    const nextFrontier = new Map<number, number>()
    for (const [companyId, loss] of frontier) {
      const previous = totalLoss.get(companyId) ?? 0
      const incremental = Math.max(0, loss - previous)
      totalLoss.set(companyId, Math.min(.85, previous + incremental))
      if (incremental <= .001) continue
      for (const edge of state.relationships) {
        if (!edge.active || edge.supplierId !== companyId) continue
        const bufferFactor = clamp(1 - edge.inventoryBufferDays / 60, .1, 1)
        const downstreamLoss = incremental * edge.dependency * (1 - edge.substitutability) * bufferFactor
        if (downstreamLoss > .001) nextFrontier.set(edge.customerId, Math.min(.85, (nextFrontier.get(edge.customerId) ?? 0) + downstreamLoss))
      }
    }
    frontier = nextFrontier
  }
  if (!totalLoss.size) return state
  const companies = state.companies.map((company) => {
    const loss = totalLoss.get(company.companyId) ?? 0
    if (!loss) return company
    const profile = state.profiles[company.companyId]
    const baseProduction = company.productionCapacity * (company.demandIndex / 100) * profile.capacityUtilisation
    return { ...company, production: clamp(baseProduction * (1 - loss), 0, company.productionCapacity), inventoryCr: Math.max(0, company.inventoryCr * (1 - loss * .01)), financialHealth: clamp(company.financialHealth - loss * 2, 0, 100), marketShare: clamp(company.marketShare * (1 - loss * .015), .001, .8) }
  })
  const shareGains = new Map<number, number>()
  for (const link of state.competitors) {
    const lossA = totalLoss.get(link.companyAId) ?? 0
    const lossB = totalLoss.get(link.companyBId) ?? 0
    if (lossA > .05) shareGains.set(link.companyBId, (shareGains.get(link.companyBId) ?? 0) + lossA * link.marketOverlap * link.rivalry * .01)
    if (lossB > .05) shareGains.set(link.companyAId, (shareGains.get(link.companyAId) ?? 0) + lossB * link.marketOverlap * link.rivalry * .01)
  }
  return { ...state, companies: companies.map((company) => ({ ...company, marketShare: clamp(company.marketShare + (shareGains.get(company.companyId) ?? 0), .001, .8) })) }
}

function buildNews(state: EconomicSimulationState, event: EconomicEvent): NewsArticle | null {
  if (!state.settings.newsEnabled) return null
  const pacingLimit = state.settings.newsPacing === 'slow' ? 1 : state.settings.newsPacing === 'advanced' ? 8 : 4
  const recentCount = state.news.filter((article) => article.publishedAt >= event.announcedAt - 7 * MINUTES_PER_DAY).length
  if (recentCount >= pacingLimit && event.severity < .8) return null
  const importance = event.severity > .85 ? 'critical' : event.severity > .65 ? 'high' : event.severity > .35 ? 'medium' : 'low'
  let summary = event.description
  const companyId = event.affectedCompanyIds.length === 1 ? event.affectedCompanyIds[0] : undefined
  const company = companyId === undefined ? undefined : state.companies[companyId]
  const profile = companyId === undefined ? undefined : state.profiles[companyId]
  if (event.type === 'earnings-surprise' && company && profile) {
    const difference = company.netProfitCr - company.expectedNetProfitCr
    summary = `${profile.name} reports revenue of ₹${company.revenueCr.toFixed(1)} crore and net profit of ₹${company.netProfitCr.toFixed(1)} crore. Modelled profit expectation was ₹${company.expectedNetProfitCr.toFixed(1)} crore, a ${difference >= 0 ? 'positive' : 'negative'} surprise of ₹${Math.abs(difference).toFixed(1)} crore.`
  } else if (event.type === 'factory-disruption' || event.type === 'environmental-disruption' || event.type === 'labour-disruption') {
    const dependentCount = state.relationships.filter((edge) => edge.supplierId === companyId).length
    if (profile) summary = `${profile.name} is facing an operating interruption. The model currently identifies ${dependentCount} direct customer relationships that may be exposed, subject to inventory buffers and alternative suppliers.`
  } else if (event.type === 'commodity-shock') {
    summary = `The simulated crude oil index is ${state.world.crudeOil.toFixed(2)} and industrial metals index is ${state.world.industrialMetals.toFixed(1)}. Cost effects vary according to each company's input mix.`
  } else if (event.type === 'repo-change') {
    summary = `The modelled policy rate is now ${(state.world.repoRate * 100).toFixed(2)}%. Funding costs and loan demand may respond differently across banks, borrowers and cash-rich companies.`
  }
  return { id: `NEWS-${event.id}`, eventId: event.id, headline: event.title, summary, category: event.category, publishedAt: event.announcedAt, companyIds: event.affectedCompanyIds, importance, read: false }
}

export function processEconomicDay(state: EconomicSimulationState, tick: number): EconomicSimulationState {
  const day = tickToParts(tick).dayIndex
  if (day <= state.lastProcessedDay) return state
  if (state.settings.mode === 'classic') return { ...state, lastProcessedDay: day }
  const rng = new Rng(0)
  rng.setState(state.rngState)
  const world = { ...state.world }
  world.gdpGrowth = clamp(world.gdpGrowth + (0.055 - world.gdpGrowth) * .012 + rng.range(-.00065, .00065), -.08, .14)
  world.inflation = clamp(world.inflation + (0.045 - world.inflation) * .018 + (world.gdpGrowth - .055) * .0008 + rng.range(-.00007, .00007), -.01, .18)
  world.liquidityIndex = clamp(world.liquidityIndex + (100 - world.liquidityIndex) * .025 + rng.range(-.2, .2), 65, 140)
  world.unemployment = clamp(world.unemployment - (world.gdpGrowth - .055) * .0007 + (0.072 - world.unemployment) * .01 + rng.range(-.00012, .00012), .025, .2)
  world.currencyIndex = clamp(world.currencyIndex + (100 - world.currencyIndex) * .008 + rng.range(-.16, .16), 75, 125)
  world.consumerDemand = clamp(world.consumerDemand + (world.gdpGrowth - .055) * .08 + (100 - world.consumerDemand) * .012 + rng.range(-.1, .1), 75, 125)
  world.governmentSpendingIndex = clamp(world.governmentSpendingIndex + (100 - world.governmentSpendingIndex) * .01 + rng.range(-.06, .06), 85, 120)
  world.policySupportIndex = clamp(world.policySupportIndex + (100 - world.policySupportIndex) * .01 + rng.range(-.04, .04), 85, 120)
  world.creditGrowth = clamp(world.creditGrowth + (.1 - world.creditGrowth) * .015 + rng.range(-.0008, .0008), -.04, .25)
  world.crudeOil = clamp(world.crudeOil + (82 - world.crudeOil) * .004 + rng.range(-.4, .4), 35, 180)
  world.industrialMetals = clamp(world.industrialMetals + (100 - world.industrialMetals) * .004 + rng.range(-.3, .3), 50, 200)
  if (day % 30 === 0) world.repoRate = clamp(world.repoRate + (world.inflation > .065 ? .0025 : world.gdpGrowth < .005 ? -.0025 : 0), .02, .12)
  world.regime = chooseRegime(world)
  world.lastUpdatedDay = day
  let next: EconomicSimulationState = { ...state, world, rngState: rng.getState(), lastProcessedDay: day }
  const generated = createEvent(next, rng, tick, next.nextEventSequence)
  if (generated) {
    next = { ...next, events: [...next.events, generated].slice(-2000), nextEventSequence: next.nextEventSequence + 1, rngState: rng.getState() }
    if (generated.effectiveAt <= tick) next = applyEvent(next, generated, tick)
  }
  next = updateCompanies(next, day)
  if (day % 90 === 0) {
    next = { ...next, companies: next.companies.map((company) => ({ ...company, expectedRevenueGrowth: company.expectedRevenueGrowth * .65 + company.revenueGrowth * .35, expectedNetProfitCr: company.expectedNetProfitCr * .65 + company.netProfitCr * .35 })) }
  }
  next = propagateSupply(next)
  next = { ...next, announcementDriftByStock: Object.fromEntries(Object.entries(next.announcementDriftByStock).map(([id, drift]) => [id, drift * .82]).filter(([, drift]) => Math.abs(drift as number) > .0005)) }
  const marketDriftByStock: Record<string, number> = {}
  if (next.settings.marketModulationEnabled && next.settings.fundamentalsEnabled) {
    for (const company of next.companies) {
      const profile = next.profiles[company.companyId]
      const earningsSurprise = (company.netProfitCr - company.expectedNetProfitCr) / Math.max(1, Math.abs(company.expectedNetProfitCr))
      const healthSignal = (company.financialHealth - 70) / 100
      marketDriftByStock[String(company.companyId)] = clamp((earningsSurprise * .08 + healthSignal * .012 + (company.revenueGrowth - company.expectedRevenueGrowth) * .06) * profile.cashResilience + (next.announcementDriftByStock[String(company.companyId)] ?? 0), -.15, .15)
    }
  }
  return { ...next, marketDriftByStock, rngState: rng.getState() }
}

export function processEconomicMinute(state: EconomicSimulationState, tick: number): EconomicSimulationState {
  if (state.settings.mode === 'classic') return state
  const dueAnnouncements = state.events.filter((event) => !event.announcementImpactApplied && event.announcedAt <= tick)
  const dueImpacts = state.events.filter((event) => !event.impactApplied && event.effectiveAt <= tick)
  const dueResolutions = state.events.filter((event) => event.resolvedAt !== undefined && event.resolvedAt <= tick && event.status !== 'resolved')
  if (!dueAnnouncements.length && !dueImpacts.length && !dueResolutions.length) return state
  let next = state
  let announcementDriftByStock = { ...state.announcementDriftByStock }
  for (const event of dueAnnouncements) {
    if (!next.settings.marketModulationEnabled || !next.settings.fundamentalsEnabled) continue
    for (const companyId of event.affectedCompanyIds) {
      const profile = next.profiles[companyId]
      let direction = -1
      if (event.type === 'new-contract' || event.type === 'policy-incentive' || event.type === 'technology-breakthrough') direction = 1
      if (event.type === 'demand-shock') direction = event.severity >= .45 ? 1 : -1
      if (event.type === 'repo-change') direction = profile.businessModel === 'bank' ? 1 : profile.debtIntensity > .4 ? -1 : .15
      if (event.type === 'commodity-shock' || event.type === 'tariff-change') direction = -(profile.costExposure.energy + profile.costExposure.materials + profile.costExposure.importedInputs) / 3
      if (event.type === 'audit-investigation' || event.type === 'labour-disruption' || event.type === 'environmental-disruption' || event.type === 'merger-acquisition') direction = -1
      if (event.type === 'earnings-surprise') direction = event.severity >= .55 ? 1 : -1
      if (event.type === 'currency-move') direction = profile.revenueSensitivity.currency > .5 ? 1 : -profile.costExposure.importedInputs
      const key = String(companyId)
      announcementDriftByStock[key] = clamp((announcementDriftByStock[key] ?? 0) + direction * event.severity * event.credibility * .045, -.12, .12)
    }
  }
  next = { ...next, announcementDriftByStock, events: next.events.map((event) => dueAnnouncements.some((due) => due.id === event.id) ? { ...event, announcementImpactApplied: true, status: 'announced' } : event) }
  for (const event of dueImpacts) next = applyEvent(next, event, tick)
  const articles = dueAnnouncements.map((event) => buildNews(next, event)).filter((item): item is NewsArticle => item !== null)
  if (articles.length) next = { ...next, news: [...next.news, ...articles].slice(-2000) }
  if (dueResolutions.length) {
    const resolvedIds = new Set(dueResolutions.map((event) => event.id))
    const suppliers = new Set(dueResolutions.flatMap((event) => event.affectedCompanyIds))
    next = { ...next, relationships: next.relationships.map((edge) => suppliers.has(edge.supplierId) ? { ...edge, active: true } : edge), events: next.events.map((event) => resolvedIds.has(event.id) ? { ...event, status: 'resolved' } : event) }
  }
  if (next.settings.marketModulationEnabled && next.settings.fundamentalsEnabled) {
    const marketDriftByStock: Record<string, number> = {}
    for (const company of next.companies) {
      const profile = next.profiles[company.companyId]
      const earningsSurprise = (company.netProfitCr - company.expectedNetProfitCr) / Math.max(1, Math.abs(company.expectedNetProfitCr))
      const healthSignal = (company.financialHealth - 70) / 100
      marketDriftByStock[String(company.companyId)] = clamp((earningsSurprise * .08 + healthSignal * .012 + (company.revenueGrowth - company.expectedRevenueGrowth) * .06) * profile.cashResilience + (next.announcementDriftByStock[String(company.companyId)] ?? 0), -.15, .15)
    }
    next = { ...next, marketDriftByStock }
  }
  return next
}

export function updateEconomicSettings(state: EconomicSimulationState, patch: Partial<EconomicSimulationState['settings']>): EconomicSimulationState {
  const settings = { ...state.settings, ...patch }
  return { ...state, settings, marketDriftByStock: settings.mode === 'classic' || !settings.marketModulationEnabled || !settings.fundamentalsEnabled ? {} : state.marketDriftByStock, announcementDriftByStock: settings.mode === 'classic' || !settings.marketModulationEnabled ? {} : state.announcementDriftByStock }
}

export function getEconomicDay(tick: number): number { return tickToParts(tick).dayIndex }
