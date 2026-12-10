import type { Sector, Stock } from '../market/types'

export type SimulationMode = 'classic' | 'economic'
export type NewsPacing = 'slow' | 'standard' | 'advanced'
export type EconomicRegime = 'expansion' | 'stable-growth' | 'inflationary-growth' | 'stagflation' | 'recession' | 'recovery' | 'credit-expansion' | 'credit-tightening'
export type EventCategory = 'monetary' | 'fiscal' | 'corporate' | 'industry' | 'international' | 'environmental' | 'consumer'
export type EconomicEventType = 'repo-change' | 'commodity-shock' | 'earnings-surprise' | 'factory-disruption' | 'new-contract' | 'regulatory-review' | 'demand-shock' | 'supply-shortage' | 'currency-move' | 'policy-incentive' | 'audit-investigation' | 'labour-disruption' | 'technology-breakthrough' | 'tariff-change' | 'environmental-disruption' | 'merger-acquisition'
export type EventStatus = 'scheduled' | 'occurred' | 'announced' | 'developing' | 'resolved'

export interface EconomicSettings {
  mode: SimulationMode
  newsPacing: NewsPacing
  newsEnabled: boolean
  marketModulationEnabled: boolean
  fundamentalsEnabled: boolean
  supplyChainEnabled: boolean
  eventFrequency: 'quiet' | 'normal' | 'active'
}

export interface CompanyProfile {
  companyId: number
  symbol: string
  name: string
  tier: 'primary' | 'extended'
  sector: Sector
  businessModel: 'bank' | 'manufacturer' | 'consumer' | 'technology' | 'healthcare' | 'energy' | 'materials'
  revenueSensitivity: { domesticDemand: number; globalDemand: number; rates: number; currency: number }
  costExposure: { energy: number; materials: number; labour: number; importedInputs: number }
  debtIntensity: number
  cashResilience: number
  inventoryDays: number
  capacityUtilisation: number
  marketShare: number
}

export interface CompanyFinancials {
  companyId: number
  revenueCr: number
  revenueGrowth: number
  cogsCr: number
  operatingExpensesCr: number
  operatingProfitCr: number
  netProfitCr: number
  cashCr: number
  debtCr: number
  interestExpenseCr: number
  inventoryCr: number
  receivablesCr: number
  payablesCr: number
  capitalExpenditureCr: number
  cashFlowFromOperationsCr: number
  cashFlowFromInvestingCr: number
  cashFlowFromFinancingCr: number
  totalAssetsCr: number
  totalLiabilitiesCr: number
  shareholderEquityCr: number
  retainedEarningsCr: number
  productionCapacity: number
  production: number
  demandIndex: number
  marketShare: number
  expectedRevenueGrowth: number
  expectedNetProfitCr: number
  creditRisk: number
  financialHealth: number
  lastUpdatedDay: number
}

export interface BusinessRelationship {
  id: string
  supplierId: number
  customerId: number
  input: string
  dependency: number
  substitutability: number
  inventoryBufferDays: number
  contractStrength: number
  paymentDays: number
  active: boolean
}

export interface CompetitiveRelationship {
  id: string
  companyAId: number
  companyBId: number
  marketOverlap: number
  rivalry: number
}

export interface WorldEconomy {
  gdpGrowth: number
  inflation: number
  repoRate: number
  liquidityIndex: number
  unemployment: number
  currencyIndex: number
  crudeOil: number
  industrialMetals: number
  consumerDemand: number
  governmentSpendingIndex: number
  policySupportIndex: number
  creditGrowth: number
  regime: EconomicRegime
  lastUpdatedDay: number
}

export interface EconomicEvent {
  id: string
  type: EconomicEventType
  category: EventCategory
  title: string
  description: string
  occurredAt: number
  announcedAt: number
  effectiveAt: number
  severity: number
  credibility: number
  affectedCompanyIds: number[]
  status: EventStatus
  impactApplied: boolean
  announcementImpactApplied: boolean
  resolvedAt?: number
  metadata: Record<string, number | string | boolean>
}

export interface NewsArticle {
  id: string
  eventId: string
  headline: string
  summary: string
  category: EventCategory
  publishedAt: number
  companyIds: number[]
  importance: 'low' | 'medium' | 'high' | 'critical'
  read: boolean
}

export interface EconomicCalendarItem {
  id: string
  title: string
  category: EventCategory
  scheduledAt: number
  affectedCompanyIds: number[]
  importance: 'low' | 'medium' | 'high'
  completed: boolean
}

export interface ImpactRecord {
  eventId: string
  companyId: number
  revenueGrowthDelta: number
  costDelta: number
  demandDelta: number
  riskDelta: number
  expectedReturnDelta: number
  explanation: string
  appliedAt: number
}

export interface EconomicSimulationState {
  schemaVersion: 1
  settings: EconomicSettings
  world: WorldEconomy
  profiles: CompanyProfile[]
  companies: CompanyFinancials[]
  relationships: BusinessRelationship[]
  competitors: CompetitiveRelationship[]
  events: EconomicEvent[]
  news: NewsArticle[]
  calendar: EconomicCalendarItem[]
  impacts: ImpactRecord[]
  marketDriftByStock: Record<string, number>
  announcementDriftByStock: Record<string, number>
  rngState: number
  lastProcessedDay: number
  nextEventSequence: number
}

export const DEFAULT_ECONOMIC_SETTINGS: EconomicSettings = {
  mode: 'classic', newsPacing: 'standard', newsEnabled: true,
  marketModulationEnabled: true, fundamentalsEnabled: true,
  supplyChainEnabled: true, eventFrequency: 'normal',
}

export interface EconomicStockInput extends Pick<Stock, 'id' | 'symbol' | 'name' | 'sector' | 'capTier' | 'marketCapCr' | 'annualDrift'> {}
