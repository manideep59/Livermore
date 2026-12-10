import type { EconomicStockInput, CompanyProfile, CompanyFinancials, BusinessRelationship, CompetitiveRelationship } from './types'

const MODEL_BY_SECTOR: Record<EconomicStockInput['sector'], CompanyProfile['businessModel']> = {
  IT: 'technology', Banking: 'bank', Pharma: 'healthcare', Energy: 'energy', Auto: 'manufacturer', FMCG: 'consumer', Metals: 'materials',
}
const EXPOSURE: Record<CompanyProfile['businessModel'], CompanyProfile['revenueSensitivity']> = {
  bank: { domesticDemand: .45, globalDemand: .1, rates: .85, currency: .15 },
  manufacturer: { domesticDemand: .7, globalDemand: .35, rates: .35, currency: .45 },
  consumer: { domesticDemand: .9, globalDemand: .15, rates: .2, currency: .15 },
  technology: { domesticDemand: .25, globalDemand: .9, rates: .2, currency: .75 },
  healthcare: { domesticDemand: .55, globalDemand: .55, rates: .15, currency: .4 },
  energy: { domesticDemand: .45, globalDemand: .65, rates: .25, currency: .65 },
  materials: { domesticDemand: .5, globalDemand: .55, rates: .3, currency: .5 },
}
const COSTS: Record<CompanyProfile['businessModel'], CompanyProfile['costExposure']> = {
  bank: { energy: .08, materials: .02, labour: .45, importedInputs: .03 },
  manufacturer: { energy: .2, materials: .42, labour: .2, importedInputs: .35 },
  consumer: { energy: .12, materials: .35, labour: .18, importedInputs: .2 },
  technology: { energy: .05, materials: .05, labour: .62, importedInputs: .12 },
  healthcare: { energy: .1, materials: .28, labour: .3, importedInputs: .25 },
  energy: { energy: .18, materials: .25, labour: .16, importedInputs: .32 },
  materials: { energy: .32, materials: .35, labour: .16, importedInputs: .28 },
}

export function createCompanyProfiles(stocks: readonly EconomicStockInput[]): CompanyProfile[] {
  return stocks.map((stock) => {
    const businessModel = MODEL_BY_SECTOR[stock.sector]
    return {
      companyId: stock.id, symbol: stock.symbol, name: stock.name, tier: stock.id < 30 ? 'primary' : 'extended', sector: stock.sector, businessModel,
      revenueSensitivity: { ...EXPOSURE[businessModel] }, costExposure: { ...COSTS[businessModel] },
      debtIntensity: stock.sector === 'Banking' ? .72 : stock.sector === 'Energy' || stock.sector === 'Auto' ? .48 : .25,
      cashResilience: stock.capTier === 'large' ? .75 : stock.capTier === 'mid' ? .55 : .35,
      inventoryDays: ['manufacturer', 'materials', 'consumer'].includes(businessModel) ? 35 : 8,
      capacityUtilisation: .72, marketShare: stock.id < 30 ? .12 : .035,
    }
  })
}

export function createCompanyFinancials(stocks: readonly EconomicStockInput[], profiles: readonly CompanyProfile[], day: number): CompanyFinancials[] {
  return stocks.map((stock) => {
    const profile = profiles[stock.id]
    const revenueCr = Math.max(250, stock.marketCapCr * (stock.sector === 'Banking' ? .22 : .85))
    const margin = stock.sector === 'Banking' ? .22 : stock.sector === 'IT' ? .2 : .12
    const netProfitCr = revenueCr * margin * .62
    const debtCr = revenueCr * profile.debtIntensity * .42
    return {
      companyId: stock.id, revenueCr, revenueGrowth: stock.annualDrift, cogsCr: revenueCr * (1 - margin) * .72,
      operatingExpensesCr: revenueCr * .18, operatingProfitCr: revenueCr * margin, netProfitCr,
      cashCr: Math.max(50, revenueCr * profile.cashResilience * .16), debtCr,
      interestExpenseCr: debtCr * .065, inventoryCr: revenueCr * profile.inventoryDays / 365 * .22,
      receivablesCr: revenueCr * .12, payablesCr: revenueCr * .09,
      capitalExpenditureCr: revenueCr * .04, cashFlowFromOperationsCr: netProfitCr + revenueCr * .025,
      cashFlowFromInvestingCr: -revenueCr * .04, cashFlowFromFinancingCr: 0,
      totalLiabilitiesCr: debtCr + revenueCr * .09, shareholderEquityCr: revenueCr * 1.8 - debtCr - revenueCr * .09,
      totalAssetsCr: revenueCr * 1.8, retainedEarningsCr: (revenueCr * 1.8 - debtCr - revenueCr * .09) * .45,
      productionCapacity: 100, production: 72, demandIndex: 100, marketShare: profile.marketShare,
      expectedRevenueGrowth: stock.annualDrift, expectedNetProfitCr: netProfitCr,
      creditRisk: Math.min(.9, profile.debtIntensity * .55), financialHealth: 72, lastUpdatedDay: day,
    }
  })
}

const INPUTS: Record<CompanyProfile['businessModel'], string[]> = {
  bank: ['deposits', 'technology services', 'branch operations'], manufacturer: ['components', 'steel', 'batteries'],
  consumer: ['packaging', 'agricultural inputs', 'logistics'], technology: ['cloud infrastructure', 'talent', 'software licences'],
  healthcare: ['active ingredients', 'packaging', 'research services'], energy: ['crude', 'equipment', 'transport'], materials: ['ore', 'energy', 'industrial chemicals'],
}

export function createBusinessRelationships(profiles: readonly CompanyProfile[]): BusinessRelationship[] {
  const edges: BusinessRelationship[] = []
  for (const customer of profiles) {
    const candidates = profiles.filter((supplier) => supplier.companyId !== customer.companyId && supplier.sector !== customer.sector)
    if (!candidates.length) continue
    const count = customer.tier === 'primary' ? 3 : 2
    for (let i = 0; i < count; i++) {
      const supplier = candidates[(customer.companyId * 7 + i * 11) % candidates.length]
      const inputs = INPUTS[customer.businessModel]
      edges.push({
        id: `REL-${supplier.companyId}-${customer.companyId}-${i}`, supplierId: supplier.companyId,
        customerId: customer.companyId, input: inputs[i % inputs.length],
        dependency: i === 0 ? .28 : .12, substitutability: i === 0 ? .45 : .7,
        inventoryBufferDays: i === 0 ? 18 : 30, contractStrength: .65, paymentDays: 45, active: true,
      })
    }
  }
  return edges
}


export function createCompetitiveRelationships(profiles: readonly CompanyProfile[]): CompetitiveRelationship[] {
  const links: CompetitiveRelationship[] = []
  for (const profile of profiles) {
    const rivals = profiles.filter((candidate) => candidate.companyId > profile.companyId && candidate.sector === profile.sector)
    for (const rival of rivals.slice(0, 2)) {
      links.push({
        id: `COMP-${profile.companyId}-${rival.companyId}`,
        companyAId: profile.companyId,
        companyBId: rival.companyId,
        marketOverlap: .35 + ((profile.companyId + rival.companyId) % 5) * .1,
        rivalry: .45 + ((profile.companyId * 3 + rival.companyId) % 4) * .1,
      })
    }
  }
  return links
}
