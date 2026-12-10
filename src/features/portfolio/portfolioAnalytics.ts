import type { SimulationControllerState } from '../../engine/controller'
import { calculatePortfolioSummary, getAverageCostPaise } from '../../engine/trading/portfolio'

export interface PortfolioHoldingRow {
  stockId: number
  symbol: string
  companyName: string
  sector: string
  quantity: number
  averageCostPaise: number
  currentPricePaise: number
  investedPaise: number
  marketValuePaise: number
  unrealisedPnlPaise: number
  returnPercent: number
}

export interface SectorAllocation {
  sector: string
  marketValuePaise: number
  weightPercent: number
}

export interface PortfolioAnalytics {
  startingCapitalPaise: number
  cashBalancePaise: number
  availableCashPaise: number
  reservedCashPaise: number
  holdingsValuePaise: number
  stockAccountValuePaise: number
  investedPaise: number
  realisedPnlPaise: number
  unrealisedPnlPaise: number
  totalPnlPaise: number
  returnPercent: number
  holdings: PortfolioHoldingRow[]
  allocations: SectorAllocation[]
  pendingOrders: SimulationControllerState['tradingAccount']['orders']
  orders: SimulationControllerState['tradingAccount']['orders']
  trades: SimulationControllerState['tradingAccount']['ledger']
  openOptionPositions: NonNullable<SimulationControllerState['optionsAccount']>['optionPositions']
}

/** Build the portfolio view from the controller's canonical trading account. */
export function selectPortfolioAnalytics(state: SimulationControllerState): PortfolioAnalytics {
  const account = state.tradingAccount
  const prices: Record<string, number> = {}
  for (const quote of state.game.quotes) prices[String(quote.stockId)] = Math.round(quote.price * 100)
  const summary = calculatePortfolioSummary(account.portfolio, prices)
  const holdings = Object.values(account.portfolio.holdings).map((holding) => {
    const stock = state.game.stocks.find((item) => item.id === holding.stockId)
    if (!stock) throw new Error(`Holding references unknown stock: ${String(holding.stockId)}`)
    const currentPricePaise = prices[String(holding.stockId)]
    const marketValuePaise = holding.quantity * currentPricePaise
    const unrealisedPnlPaise = marketValuePaise - holding.totalCostPaise
    return {
      stockId: stock.id,
      symbol: stock.symbol,
      companyName: stock.name,
      sector: stock.sector,
      quantity: holding.quantity,
      averageCostPaise: getAverageCostPaise(holding),
      currentPricePaise,
      investedPaise: holding.totalCostPaise,
      marketValuePaise,
      unrealisedPnlPaise,
      returnPercent: holding.totalCostPaise > 0 ? unrealisedPnlPaise / holding.totalCostPaise * 100 : 0,
    }
  }).sort((a, b) => b.marketValuePaise - a.marketValuePaise)

  const allocationMap = new Map<string, number>()
  for (const holding of holdings) allocationMap.set(holding.sector, (allocationMap.get(holding.sector) ?? 0) + holding.marketValuePaise)
  const allocations = [...allocationMap.entries()].map(([sector, marketValuePaise]) => ({
    sector,
    marketValuePaise,
    weightPercent: summary.marketValuePaise > 0 ? marketValuePaise / summary.marketValuePaise * 100 : 0,
  })).sort((a, b) => b.marketValuePaise - a.marketValuePaise)

  const cashBalancePaise = account.wallet.cashBalancePaise
  const stockAccountValuePaise = cashBalancePaise + summary.marketValuePaise
  const totalPnlPaise = summary.totalPnlPaise
  const pendingOrders = account.orders.filter((order) => order.status === 'pending').sort((a, b) => b.createdAt - a.createdAt)

  return {
    startingCapitalPaise: account.wallet.startingCapitalPaise,
    cashBalancePaise,
    availableCashPaise: cashBalancePaise - account.wallet.reservedCashPaise,
    reservedCashPaise: account.wallet.reservedCashPaise,
    holdingsValuePaise: summary.marketValuePaise,
    stockAccountValuePaise,
    investedPaise: summary.totalInvestedPaise,
    realisedPnlPaise: summary.realisedPnlPaise,
    unrealisedPnlPaise: summary.unrealisedPnlPaise,
    totalPnlPaise,
    returnPercent: account.wallet.startingCapitalPaise > 0 ? totalPnlPaise / account.wallet.startingCapitalPaise * 100 : 0,
    holdings,
    allocations,
    pendingOrders,
    orders: [...account.orders].sort((a, b) => b.createdAt - a.createdAt),
    trades: [...account.ledger].sort((a, b) => b.executedAt - a.executedAt),
    openOptionPositions: state.optionsAccount?.optionPositions.filter((position) => position.status === 'open') ?? [],
  }
}
