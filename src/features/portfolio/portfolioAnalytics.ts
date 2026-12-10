import type { SimulationControllerState } from '../../engine/controller'
import { tickToParts } from '../../engine/clock'
import { getOptionExpiryTick } from '../../engine/options/contracts'
import { calculateOptionGreeks } from '../../engine/options/greeks'
import { calculateBlackScholes } from '../../engine/options/pricing'
import { calculatePortfolioSummary, getAverageCostPaise } from '../../engine/trading/portfolio'

export interface PortfolioHoldingRow {
  stockId: number; symbol: string; companyName: string; sector: string; quantity: number
  averageCostPaise: number; currentPricePaise: number; investedPaise: number
  marketValuePaise: number; unrealisedPnlPaise: number; returnPercent: number
}
export interface SectorAllocation { sector: string; marketValuePaise: number; weightPercent: number }
export interface EquityPoint { tick: number; label: string; valuePaise: number; drawdownPercent: number }
export interface DailyPnlPoint { dayIndex: number; label: string; realisedPnlPaise: number }
export interface OptionValuationRow {
  positionId: string; contractId: string; underlyingSymbol: string; optionType: string; side: 'long'|'short'
  lots: number; quantity: number; entryPremiumPaise: number; markPremiumPaise: number
  marketValuePaise: number; unrealisedPnlPaise: number; delta: number; gamma: number
  thetaPerDayPaise: number; vegaPerVolatilityPointPaise: number; marginReservedPaise: number
}
export interface PortfolioAnalytics {
  startingCapitalPaise: number; cashBalancePaise: number; availableCashPaise: number; reservedCashPaise: number
  holdingsValuePaise: number; stockAccountValuePaise: number; totalAccountEquityPaise: number
  investedPaise: number; realisedPnlPaise: number; unrealisedPnlPaise: number; totalPnlPaise: number
  stockReturnPercent: number; totalReturnPercent: number; returnPercent: number; optionRealisedPnlPaise: number
  optionUnrealisedPnlPaise: number; optionMarketValuePaise: number; optionMarginReservedPaise: number
  holdings: PortfolioHoldingRow[]; allocations: SectorAllocation[]
  pendingOrders: SimulationControllerState['tradingAccount']['orders']
  orders: SimulationControllerState['tradingAccount']['orders']
  trades: SimulationControllerState['tradingAccount']['ledger']
  optionTrades: NonNullable<SimulationControllerState['optionsAccount']>['optionTradeLedger']
  openOptionPositions: NonNullable<SimulationControllerState['optionsAccount']>['optionPositions']
  optionValuations: OptionValuationRow[]; equityCurve: EquityPoint[]; dailyPnl: DailyPnlPoint[]
  risk: { largestHoldingPercent: number; largestSectorPercent: number; concentrationHhi: number; topHoldingSymbol: string|null; maxDrawdownPercent: number; stockVolatilityPercent: number }
}
function moneyPercent(n:number):number { return Number.isFinite(n) ? n : 0 }

/** Reconstructs stock-only daily equity from actual fills and recorded candle closes.
 * Options cashflows are deliberately excluded from this historical series; the current unified
 * equity value below includes marked open option positions. No historical option values are invented.
 */
function buildStockEquityCurve(state:SimulationControllerState): EquityPoint[] {
  const all = Object.values(state.history).flat()
  if (!all.length) return []
  const byTick = new Map<number, Map<string, number>>()
  for (const candle of all) {
    const day = tickToParts(candle.startTick).dayIndex
    const key = day * 100000 + tickToParts(candle.startTick).minuteOfDay
    const prices = byTick.get(key) ?? new Map<string,number>()
    prices.set(String(candle.stockId), Math.round(candle.close*100))
    byTick.set(key,prices)
  }
  const daily = new Map<number, {tick:number; prices:Map<string,number>}>()
  for (const [key,prices] of byTick) {
    const tick = Math.floor(key/100000) * 1440 + (key%100000)
    const day = Math.floor(key/100000)
    const existing=daily.get(day)
    if (!existing || tick>existing.tick) daily.set(day,{tick,prices})
  }
  const fills=[...state.tradingAccount.ledger].sort((a,b)=>a.executedAt-b.executedAt)
  const holdings=new Map<string,number>(); let cash=state.tradingAccount.wallet.startingCapitalPaise; let fillIndex=0
  const lastPrices=new Map<string,number>(); const result:EquityPoint[]=[]; let peak=0
  for (const [,snapshot] of [...daily.entries()].sort((a,b)=>a[0]-b[0])) {
    for (const [id,price] of snapshot.prices) lastPrices.set(id,price)
    while(fillIndex<fills.length && fills[fillIndex].executedAt<=snapshot.tick) {
      const fill=fills[fillIndex++]; const key=String(fill.stockId)
      const signed=fill.side==='buy' ? -fill.notionalPaise : fill.notionalPaise
      cash+=signed; holdings.set(key,(holdings.get(key)??0)+(fill.side==='buy'?fill.quantity:-fill.quantity))
    }
    let value=cash
    for(const [id,quantity] of holdings) value+=quantity*(lastPrices.get(id)??0)
    peak=Math.max(peak,value)
    const drawdown=peak>0?(peak-value)/peak*100:0
    result.push({tick:snapshot.tick,label:`Day ${tickToParts(snapshot.tick).dayIndex+1}`,valuePaise:Math.round(value),drawdownPercent:drawdown})
  }
  return result
}
function buildDailyPnl(state:SimulationControllerState):DailyPnlPoint[] {
  const fills=[...state.tradingAccount.ledger].sort((a,b)=>a.executedAt-b.executedAt)
  const positions=new Map<string,{quantity:number;costPaise:number}>()
  const totals=new Map<number,number>()
  for(const fill of fills) {
    const key=String(fill.stockId); const current=positions.get(key)??{quantity:0,costPaise:0}
    let realised=0
    if(fill.side==='buy') {
      positions.set(key,{quantity:current.quantity+fill.quantity,costPaise:current.costPaise+fill.notionalPaise})
    } else {
      const allocated=fill.quantity===current.quantity?current.costPaise:Math.round(current.costPaise*(fill.quantity/current.quantity))
      realised=fill.notionalPaise-allocated
      const remaining=current.quantity-fill.quantity
      positions.set(key,remaining===0?{quantity:0,costPaise:0}:{quantity:remaining,costPaise:current.costPaise-allocated})
    }
    const day=tickToParts(fill.executedAt).dayIndex
    totals.set(day,(totals.get(day)??0)+realised)
  }
  return [...totals.entries()].sort((a,b)=>a[0]-b[0]).map(([dayIndex,realisedPnlPaise])=>({dayIndex,label:`Day ${dayIndex+1}`,realisedPnlPaise}))
}

export function selectPortfolioAnalytics(state: SimulationControllerState): PortfolioAnalytics {
  const account=state.tradingAccount; const prices:Record<string,number>={}
  for(const quote of state.game.quotes) prices[String(quote.stockId)]=Math.round(quote.price*100)
  const summary=calculatePortfolioSummary(account.portfolio,prices)
  const holdings=Object.values(account.portfolio.holdings).map((holding)=>{
    const stock=state.game.stocks.find(item=>item.id===holding.stockId)
    if(!stock) throw new Error(`Holding references unknown stock: ${String(holding.stockId)}`)
    const currentPricePaise=prices[String(holding.stockId)]??0
    const marketValuePaise=holding.quantity*currentPricePaise
    const unrealisedPnlPaise=marketValuePaise-holding.totalCostPaise
    return {stockId:stock.id,symbol:stock.symbol,companyName:stock.name,sector:stock.sector,quantity:holding.quantity,
      averageCostPaise:getAverageCostPaise(holding),currentPricePaise,investedPaise:holding.totalCostPaise,
      marketValuePaise,unrealisedPnlPaise,returnPercent:holding.totalCostPaise>0?unrealisedPnlPaise/holding.totalCostPaise*100:0}
  }).sort((a,b)=>b.marketValuePaise-a.marketValuePaise)
  const allocationMap=new Map<string,number>()
  for(const h of holdings) allocationMap.set(h.sector,(allocationMap.get(h.sector)??0)+h.marketValuePaise)
  const allocations=[...allocationMap].map(([sector,marketValuePaise])=>({sector,marketValuePaise,weightPercent:summary.marketValuePaise>0?marketValuePaise/summary.marketValuePaise*100:0})).sort((a,b)=>b.marketValuePaise-a.marketValuePaise)
  const optionAccount=state.optionsAccount
  const optionValuations:OptionValuationRow[]=(optionAccount?.optionPositions??[]).filter(p=>p.status==='open').map(position=>{
    const stock=state.game.stocks.find(s=>s.id===position.contract.underlyingStockId)
    const quote=state.game.quotes.find(q=>q.stockId===position.contract.underlyingStockId)
    if(!stock||!quote) throw new Error(`Missing option underlying market data: ${position.contract.underlyingStockId}`)
    const spot=Math.round(quote.price*100); const expiry=getOptionExpiryTick(position.contract)
    const timeToExpiryYears=Math.max(0,expiry-state.game.tick)/(1440*365)
    const riskFreeRate=state.optionsConfig?.riskFreeRate??0.06
    const inputs={optionType:position.contract.optionType,spotPricePaise:spot,strikePricePaise:position.contract.strikePricePaise,
      volatility:stock.annualVol,riskFreeRate,timeToExpiryYears}
    const markPremiumPaise=Math.max(0,Math.round(calculateBlackScholes(inputs).theoreticalPricePaise))
    const greeks=calculateOptionGreeks(inputs); const quantity=position.lots*position.contract.lotSize
    const marketValuePaise=quantity*markPremiumPaise
    const entryPremiumPaise=position.averageEntryPremiumPaise??0
    const unrealisedPnlPaise=(position.side==='long'?1:-1)*quantity*(markPremiumPaise-entryPremiumPaise)
    return {positionId:position.positionId,contractId:position.contract.id,underlyingSymbol:stock.symbol,optionType:position.contract.optionType,
      side:position.side,lots:position.lots,quantity,entryPremiumPaise,markPremiumPaise,marketValuePaise,unrealisedPnlPaise,
      delta:greeks.delta*(position.side==='long'?1:-1)*quantity,gamma:greeks.gamma*(position.side==='long'?1:-1)*quantity,
      thetaPerDayPaise:greeks.thetaPerDayPaise*(position.side==='long'?1:-1)*quantity,
      vegaPerVolatilityPointPaise:greeks.vegaPerVolatilityPointPaise*(position.side==='long'?1:-1)*quantity,
      marginReservedPaise:position.marginReservedPaise??0}
  })
  const cashBalancePaise=account.wallet.cashBalancePaise
  const holdingsValuePaise=summary.marketValuePaise
  const stockAccountValuePaise=cashBalancePaise+holdingsValuePaise
  const optionMarketValuePaise=optionValuations.reduce((sum,p)=>sum+(p.side==='long'?p.marketValuePaise:-p.marketValuePaise),0)
  const optionUnrealisedPnlPaise=optionValuations.reduce((sum,p)=>sum+p.unrealisedPnlPaise,0)
  const optionRealisedPnlPaise=optionAccount?.optionRealisedPnlPaise??0
  const totalAccountEquityPaise=stockAccountValuePaise+optionMarketValuePaise
  const totalPnlPaise=summary.totalPnlPaise+optionRealisedPnlPaise+optionUnrealisedPnlPaise
  const pendingOrders=account.orders.filter(order=>order.status==='pending').sort((a,b)=>b.createdAt-a.createdAt)
  const sectorLargest=allocations[0]?.weightPercent??0
  const largestHolding=holdings[0]
  const weights=holdings.map(h=>summary.marketValuePaise>0?h.marketValuePaise/summary.marketValuePaise:0)
  const concentrationHhi=weights.reduce((sum,w)=>sum+w*w,0)
  const equityCurve=buildStockEquityCurve(state)
  const maxDrawdownPercent=equityCurve.reduce((max,p)=>Math.max(max,p.drawdownPercent),0)
  const dailyReturns=equityCurve.slice(1).map((p,i)=>equityCurve[i].valuePaise>0?(p.valuePaise/equityCurve[i].valuePaise-1)*100:0)
  const mean=dailyReturns.length?dailyReturns.reduce((a,b)=>a+b,0)/dailyReturns.length:0
  const variance=dailyReturns.length?dailyReturns.reduce((sum,v)=>sum+(v-mean)**2,0)/dailyReturns.length:0
  const stockVolatilityPercent=Math.sqrt(variance)*Math.sqrt(252)
  return {
    startingCapitalPaise:account.wallet.startingCapitalPaise,cashBalancePaise,availableCashPaise:cashBalancePaise-account.wallet.reservedCashPaise,
    reservedCashPaise:account.wallet.reservedCashPaise,holdingsValuePaise,stockAccountValuePaise,totalAccountEquityPaise,
    investedPaise:summary.totalInvestedPaise,realisedPnlPaise:summary.realisedPnlPaise,unrealisedPnlPaise:summary.unrealisedPnlPaise,
    totalPnlPaise,stockReturnPercent:account.wallet.startingCapitalPaise>0?summary.totalPnlPaise/account.wallet.startingCapitalPaise*100:0,
    totalReturnPercent:account.wallet.startingCapitalPaise>0?totalPnlPaise/account.wallet.startingCapitalPaise*100:0,
    returnPercent:account.wallet.startingCapitalPaise>0?totalPnlPaise/account.wallet.startingCapitalPaise*100:0,
    optionRealisedPnlPaise,optionUnrealisedPnlPaise,optionMarketValuePaise,optionMarginReservedPaise:optionValuations.reduce((sum,p)=>sum+p.marginReservedPaise,0),
    holdings,allocations,pendingOrders,orders:[...account.orders].sort((a,b)=>b.createdAt-a.createdAt),
    trades:[...account.ledger].sort((a,b)=>b.executedAt-a.executedAt),optionTrades:[...(optionAccount?.optionTradeLedger??[])].sort((a,b)=>b.executedAtTick-a.executedAtTick),
    openOptionPositions:optionAccount?.optionPositions.filter(p=>p.status==='open')??[],optionValuations,equityCurve,dailyPnl:buildDailyPnl(state),
    risk:{largestHoldingPercent:summary.marketValuePaise>0?(largestHolding?.marketValuePaise??0)/summary.marketValuePaise*100:0,
      largestSectorPercent:sectorLargest,concentrationHhi,topHoldingSymbol:largestHolding?.symbol??null,maxDrawdownPercent,stockVolatilityPercent:moneyPercent(stockVolatilityPercent)}
  }
}
