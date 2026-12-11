import { useMemo, useState } from 'react'
import { formatIST, tickToParts } from '../../engine/clock'
import { generateOptionChain } from '../../engine/options/chain'
import { generateOptionExpiryCalendar } from '../../engine/options/expiry'
import { calculateImpliedVolatility } from '../../engine/options/impliedVolatility'
import { priceOptionContract } from '../../engine/options/market'
import type { OptionContract, OptionType } from '../../engine/options/contracts'
import type { ControllerOptionOrderSide } from '../../engine/controller'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import {
  buildStrategyPayoffCurve,
  OPTION_STRATEGIES,
  type StrategyLeg,
} from '../../features/options/optionsAnalytics'
import { InteractiveCandlestickChart } from '../dashboard/InteractiveCandlestickChart'
import type { ChartPanelConfig } from '../../features/dashboard/dashboardStore'
import { generateMarketDepth } from '../../engine/market/depth'
import { MarketDepthPanel } from '../market/MarketDepthPanel'
import { createOptionStrategyPlan } from '../../engine/trading/optionsStrategyAutomation'

type TicketAction = 'open-long' | 'open-short' | 'close-long' | 'close-short'
type OrderMode = 'market' | 'limit'
type ChainQuote = ReturnType<typeof priceOptionContract>

function moneyPaise(value: number): string {
  return `₹${(value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatExpiry(dayIndex: number): string {
  return formatIST(dayIndex * 1440 + 15 * 60 + 30).split(',').slice(1, 2).join(',').trim()
}

function safeImpliedVolatility(contract: OptionContract, quote: ChainQuote, riskFreeRate: number): number | null {
  if (quote.status !== 'active' || quote.timeToExpiryYears <= 0) return null
  try {
    return calculateImpliedVolatility({
      optionType: contract.optionType,
      spotPricePaise: quote.underlyingPricePaise,
      strikePricePaise: contract.strikePricePaise,
      marketPricePaise: quote.midPricePaise,
      riskFreeRate,
      timeToExpiryYears: quote.timeToExpiryYears,
    }).impliedVolatility
  } catch {
    return null
  }
}

function buildStrategyLegs(
  strategyId: string,
  contracts: OptionContract[],
  quotes: Map<string, ChainQuote>,
  atmStrike: number,
  strikeStep: number,
): StrategyLeg[] {
  const findLeg = (optionType: OptionType, strike: number): StrategyLeg | null => {
    const contract = contracts.find((item) => item.optionType === optionType && item.strikePricePaise === strike)
    if (!contract) return null
    const quote = quotes.get(contract.id)
    if (!quote || quote.status !== 'active') return null
    return {
      optionType,
      side: 'long',
      strikePricePaise: strike,
      premiumPaise: quote.askPricePaise ?? quote.midPricePaise,
      quantity: contract.lotSize,
    }
  }
  const shortLeg = (optionType: OptionType, strike: number): StrategyLeg | null => {
    const leg = findLeg(optionType, strike)
    return leg ? { ...leg, side: 'short', premiumPaise: quotes.get(contracts.find((item) => item.optionType === optionType && item.strikePricePaise === strike)?.id ?? '')?.bidPricePaise ?? leg.premiumPaise } : null
  }
  const call = findLeg('CE', atmStrike)
  const put = findLeg('PE', atmStrike)
  const legsByStrategy: Record<string, (StrategyLeg | null)[]> = {
    'long-call': [call],
    'long-put': [put],
    'bull-call-spread': [call, shortLeg('CE', atmStrike + strikeStep)],
    'bear-put-spread': [put, shortLeg('PE', atmStrike - strikeStep)],
    straddle: [call, put],
    strangle: [findLeg('PE', atmStrike - strikeStep), findLeg('CE', atmStrike + strikeStep)],
  }
  return (legsByStrategy[strategyId] ?? []).filter((leg): leg is StrategyLeg => leg !== null)
}

function StrategyPayoff({ legs, spotPricePaise }: { legs: StrategyLeg[]; spotPricePaise: number }) {
  const curve = useMemo(() => buildStrategyPayoffCurve(legs, spotPricePaise, 0.35, 48), [legs, spotPricePaise])
  if (legs.length === 0 || curve.length === 0) return <p className="muted">Select a strategy with available strikes to preview its payoff.</p>
  const min = Math.min(...curve.map((point) => point.pnlPaise), 0)
  const max = Math.max(...curve.map((point) => point.pnlPaise), 0)
  const span = Math.max(1, max - min)
  const points = curve.map((point, index) => `${(index / (curve.length - 1)) * 620 + 10},${200 - ((point.pnlPaise - min) / span) * 180}`).join(' ')
  const zeroY = 200 - ((0 - min) / span) * 180
  const best = Math.max(...curve.map((point) => point.pnlPaise))
  const worst = Math.min(...curve.map((point) => point.pnlPaise))
  return <div className="strategy-payoff">
    <svg viewBox="0 0 640 220" role="img" aria-label="Estimated strategy expiry payoff chart">
      <line x1="10" x2="630" y1={zeroY} y2={zeroY} stroke="#A8B3C7" strokeDasharray="5 5" opacity=".55"/>
      <polyline points={points} fill="none" stroke="#5BC0BE" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"/>
    </svg>
    <div className="strategy-payoff-meta"><span>Sampled max: <b className={best >= 0 ? 'positive-text' : 'negative-text'}>{moneyPaise(best)}</b></span><span>Sampled min: <b className={worst >= 0 ? 'positive-text' : 'negative-text'}>{moneyPaise(worst)}</b></span></div>
    <p className="muted small">Expiry payoff estimate using current executable bid/ask premiums. Excludes fees, taxes, slippage after entry and margin funding. The plotted range is ±35% of the current underlying price.</p>
  </div>
}

export function OptionsWorkspace() {
  const controller = useSimulationStore((state) => state.controller)
  const placeOptionLimitOrder = useSimulationStore((state) => state.placeOptionLimitOrder)
  const cancelOptionOrder = useSimulationStore((state) => state.cancelOptionOrder)
  const modifyOptionOrder = useSimulationStore((state) => state.modifyOptionOrder)
  const executeOptionMarketTrade = useSimulationStore((state) => state.executeOptionMarketTrade)
  const submitOptionStrategyPlan = useSimulationStore((state) => state.submitOptionStrategyPlan)
  const recoverOptionStrategyPlan = useSimulationStore((state) => state.recoverOptionStrategyPlan)
  const [underlyingId, setUnderlyingId] = useState(0)
  const [expiryDay, setExpiryDay] = useState<number | null>(null)
  const [selectedContractId, setSelectedContractId] = useState('')
  const [ticketAction, setTicketAction] = useState<TicketAction>('open-long')
  const [orderMode, setOrderMode] = useState<OrderMode>('market')
  const [lotsInput, setLotsInput] = useState('1')
  const [limitPremiumInput, setLimitPremiumInput] = useState('')
  const [positionId, setPositionId] = useState('')
  const [editingOrderId, setEditingOrderId] = useState('')
  const [editingOrderLots, setEditingOrderLots] = useState('1')
  const [editingOrderPrice, setEditingOrderPrice] = useState('')
  const [activeTab, setActiveTab] = useState<'positions' | 'orders' | 'trades' | 'strategies'>('positions')
  const [strategyId, setStrategyId] = useState('long-call')
  const [strategyNameInput, setStrategyNameInput] = useState('Options strategy')
  const [strategyLotsInput, setStrategyLotsInput] = useState('1')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const stock = controller?.game.stocks.find((item) => item.id === underlyingId) ?? controller?.game.stocks[0]
  const spotQuote = controller?.game.quotes.find((item) => item.stockId === stock?.id)
  const optionsAccount = controller?.optionsAccount
  const riskFreeRate = controller?.optionsConfig?.riskFreeRate ?? 0.06
  const currentDay = controller ? tickToParts(controller.game.tick).dayIndex : 0
  const expiries = useMemo(() => {
    if (!controller) return []
    return generateOptionExpiryCalendar(currentDay, currentDay + 35, {
      calendarSeed: controller.game.calendarSeed,
      weeklyExpiryWeekday: 3,
      includeMonthlyExpiry: true,
    }).filter((expiry) => expiry.dayIndex * 1440 + 15 * 60 + 30 > controller.game.tick)
  }, [controller, currentDay])
  const selectedExpiry = expiries.find((expiry) => expiry.dayIndex === expiryDay) ?? expiries[0]
  const spotPaise = spotQuote ? Math.max(1, Math.round(spotQuote.price * 100)) : 0
  const strikeStepPaise = Math.max(500, Math.round(spotPaise / 50 / 500) * 500)
  const lotSize = stock?.capTier === 'large' ? 25 : 50
  const chain = useMemo(() => {
    if (!controller || !stock || !spotQuote || !selectedExpiry) return null
    return generateOptionChain({
      underlyingStockId: stock.id,
      underlyingPricePaise: Math.max(1, Math.round(spotQuote.price * 100)),
      strikeStepPaise,
      strikesEachSide: 6,
      lotSize,
      expiries: [selectedExpiry],
      calendarSeed: controller.game.calendarSeed,
      nowTick: controller.game.tick,
    })
  }, [controller, stock, spotQuote, selectedExpiry, strikeStepPaise, lotSize])
  const quotes = useMemo(() => {
    const map = new Map<string, ChainQuote>()
    if (!controller || !chain || !stock || !spotQuote) return map
    for (const contract of chain.contracts) {
      map.set(contract.id, priceOptionContract(contract, {
        underlyingPricePaise: Math.round(spotQuote.price * 100),
        annualizedVolatility: stock.annualVol,
        riskFreeRate,
      }, controller.game.tick))
    }
    return map
  }, [controller, chain, stock, spotQuote, riskFreeRate])
  const contracts = chain?.contracts ?? []
  const selectedContract = contracts.find((item) => item.id === selectedContractId) ?? contracts.find((item) => item.optionType === 'CE' && item.strikePricePaise === chain?.atmStrikePricePaise) ?? contracts[0]
  const selectedQuote = selectedContract ? quotes.get(selectedContract.id) : undefined
  const underlyingDepth = controller && stock && spotQuote
    ? generateMarketDepth(controller.game.seed, stock, Math.round(spotQuote.price * 100), controller.game.tick)
    : null
  const openPositions = optionsAccount?.optionPositions.filter((position) => position.status === 'open') ?? []
  const selectedPosition = openPositions.find((position) => position.positionId === positionId)
  const lots = Number(lotsInput)
  const limitPremiumPaise = Math.round(Number(limitPremiumInput) * 100)
  const estimatedPremium = selectedQuote
    ? ticketAction === 'open-long' || ticketAction === 'close-short'
      ? selectedQuote.askPricePaise ?? selectedQuote.midPricePaise
      : selectedQuote.bidPricePaise ?? selectedQuote.midPricePaise
    : 0
  const estimatedNotional = Number.isSafeInteger(lots) && lots > 0 && selectedContract
    ? lots * selectedContract.lotSize * estimatedPremium
    : 0
  const pendingOrders = (controller?.optionOrders ?? []).filter((order) => order.status === 'pending' || order.status === 'partially-filled')
  const strategyLegs = useMemo(() => {
    if (!chain) return []
    return buildStrategyLegs(strategyId, chain.contracts, quotes, chain.atmStrikePricePaise, strikeStepPaise)
  }, [chain, strategyId, quotes, strikeStepPaise])
  const chartPanel = useMemo<ChartPanelConfig>(() => ({
    id: 'options-underlying-chart',
    type: 'candlestick' as const,
    title: stock ? `${stock.symbol} · Underlying` : 'Underlying chart',
    source: 'selected-stock' as const,
    visible: true,
    stockId: stock?.id,
    timeframe: '1m' as const,
    indicators: ['sma'],
  }), [stock])

  if (!controller || !stock || !spotQuote || !optionsAccount) {
    return <main className="page-content"><p className="muted">Initialising options market…</p></main>
  }

  const submitOrder = () => {
    setNotice('')
    setError('')
    try {
      if (!selectedContract || !selectedQuote || selectedQuote.status !== 'active') throw new Error('Select an active option contract.')
      if (!Number.isSafeInteger(lots) || lots <= 0) throw new Error('Enter a valid positive lot quantity.')
      if (ticketAction.startsWith('close-') && !selectedPosition) throw new Error('Select an open position to close.')
      if (orderMode === 'limit' && (!Number.isSafeInteger(limitPremiumPaise) || limitPremiumPaise <= 0)) throw new Error('Enter a valid limit premium.')
      if (orderMode === 'limit' && ticketAction === 'close-short') throw new Error('Short-position buyback currently uses the engine market execution path. Choose Market for this action.')
      if (ticketAction === 'close-long' && selectedPosition && (selectedPosition.side !== 'long' || selectedPosition.contract.id !== selectedContract.id || lots > selectedPosition.lots)) {
        throw new Error('The selected long position does not match this contract or has insufficient lots.')
      }
      if (ticketAction === 'close-short' && selectedPosition && (selectedPosition.side !== 'short' || selectedPosition.contract.id !== selectedContract.id || lots > selectedPosition.lots)) {
        throw new Error('The selected short position does not match this contract or has insufficient lots.')
      }
      if (orderMode === 'market') {
        const tradeId = executeOptionMarketTrade({
          action: ticketAction,
          contract: selectedContract,
          lots,
          ...(selectedPosition ? { positionId: selectedPosition.positionId } : {}),
        })
        setNotice(`Option trade ${tradeId} executed by the simulation engine.`)
      } else {
        const side: ControllerOptionOrderSide = ticketAction === 'open-long' ? 'buy' : ticketAction === 'open-short' ? 'short' : 'sell'
        const id = placeOptionLimitOrder({
          side,
          contract: selectedContract,
          lots,
          limitPricePaise: limitPremiumPaise,
          ...(ticketAction === 'close-long' && selectedPosition ? { positionId: selectedPosition.positionId } : {}),
        })
        setNotice(`Limit order ${id} accepted. It remains pending until the engine finds an eligible simulated fill.`)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to submit option order.')
    }
  }

  const submitMultiLegStrategy = () => {
    setNotice('')
    setError('')
    try {
      if (!chain || strategyLegs.length < 2) throw new Error('Choose a multi-leg strategy with at least two available contracts.')
      if (!strategyNameInput.trim()) throw new Error('Enter a strategy name.')
      const strategyLots = Number(strategyLotsInput)
      if (!Number.isSafeInteger(strategyLots) || strategyLots <= 0) throw new Error('Strategy lots must be a positive whole number.')
      const plan = createOptionStrategyPlan({
        id: `OPT-STR-${controller.game.tick}-${(controller.advancedTrading?.optionStrategyPlans.length ?? 0) + 1}`,
        name: strategyNameInput.trim(),
        createdAt: controller.game.tick,
        legs: strategyLegs.map((leg, index) => {
          const contract = contracts.find((item) => item.optionType === leg.optionType && item.strikePricePaise === leg.strikePricePaise)
          if (!contract) throw new Error(`Contract unavailable for ${leg.optionType} ${leg.strikePricePaise}`)
          return {
            id: `LEG-${index + 1}`,
            contract,
            side: leg.side === 'long' ? 'buy' as const : 'short' as const,
            lots: strategyLots,
            limitPricePaise: leg.premiumPaise,
          }
        }),
      })
      submitOptionStrategyPlan(plan)
      setNotice(`Multi-leg strategy "${plan.name}" submitted. Each leg is independently matched; monitor partial fills and recovery status below.`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to submit multi-leg strategy.')
    }
  }

  const markPosition = (position: typeof openPositions[number]) => {
    const underlying = controller.game.quotes.find((quote) => quote.stockId === position.contract.underlyingStockId)
    const underlyingStock = controller.game.stocks.find((item) => item.id === position.contract.underlyingStockId)
    if (!underlying || !underlyingStock) return null
    const mark = priceOptionContract(position.contract, {
      underlyingPricePaise: Math.round(underlying.price * 100),
      annualizedVolatility: underlyingStock.annualVol,
      riskFreeRate,
    }, controller.game.tick)
    const quantity = position.lots * position.contract.lotSize
    const entry = position.averageEntryPremiumPaise ?? 0
    const pnl = (position.side === 'long' ? mark.midPricePaise - entry : entry - mark.midPricePaise) * quantity
    return { mark, quantity, pnl }
  }

  const tabButton = (id: typeof activeTab, label: string) => <button className={activeTab === id ? 'active' : ''} onClick={() => setActiveTab(id)}>{label}</button>

  return <main className="page-content options-terminal">
    <div className="page-intro">
      <div><p className="eyebrow">LIVERMORE DERIVATIVES DESK</p><h1>Options terminal</h1><p className="muted">Explore simulated option contracts, model Greeks, manage positions and inspect strategy payoffs.</p></div>
      <div className="session-pill"><span className="status-dot"/> SIMULATED · {formatIST(controller.game.tick)}</div>
    </div>

    <div className="options-summary-grid">
      <div className="stat-card panel"><span>Underlying</span><strong>{stock.symbol}</strong><small>{moneyPaise(spotPaise)} spot</small></div>
      <div className="stat-card panel"><span>Available cash</span><strong>{moneyPaise(optionsAccount.wallet.cashBalancePaise - optionsAccount.wallet.reservedCashPaise)}</strong><small>After option and stock reservations</small></div>
      <div className="stat-card panel"><span>Open option positions</span><strong>{openPositions.length}</strong><small>{pendingOrders.length} pending option orders</small></div>
      <div className="stat-card panel"><span>Reserved margin</span><strong>{moneyPaise(openPositions.reduce((sum, position) => sum + (position.marginReservedPaise ?? 0), 0))}</strong><small>Short-option margin</small></div>
    </div>

    <div className="options-toolbar panel">
      <label>Underlying<select value={stock.id} onChange={(event) => { setUnderlyingId(Number(event.target.value)); setSelectedContractId('') }}>{controller.game.stocks.map((item) => <option key={item.id} value={item.id}>{item.symbol} · {item.name}</option>)}</select></label>
      <label>Expiry<select value={selectedExpiry?.dayIndex ?? ''} onChange={(event) => setExpiryDay(Number(event.target.value))}>{expiries.map((expiry) => <option key={expiry.dayIndex} value={expiry.dayIndex}>{formatExpiry(expiry.dayIndex)} · {expiry.kind}</option>)}</select></label>
      <div className="options-underlying-price"><span className="muted small">Underlying price</span><strong>{moneyPaise(spotPaise)}</strong><span className="muted small">Model volatility {(stock.annualVol * 100).toFixed(1)}% · lot size {lotSize}</span></div>
    </div>

    {underlyingDepth && <MarketDepthPanel depth={underlyingDepth} title={`${stock.symbol} · Underlying liquidity`} subtitle="Reference depth used by the options liquidity allocation model"/>}

    <div className="options-main-grid">
      <section className="panel options-chain-panel">
        <div className="panel-heading"><div><h2>Options chain</h2><p>Calls and puts · strike prices in ₹ · premiums are simulated</p></div><span className="neutral-pill">ATM {moneyPaise(chain?.atmStrikePricePaise ?? 0)}</span></div>
        <div className="options-chain-wrap">
          <table className="options-chain-table">
            <thead><tr><th colSpan={4}>CALL OPTIONS</th><th className="strike-col">STRIKE</th><th colSpan={4}>PUT OPTIONS</th></tr><tr><th>Bid</th><th>Ask</th><th>IV</th><th>Δ</th><th>₹</th><th>Δ</th><th>IV</th><th>Bid</th><th>Ask</th></tr></thead>
            <tbody>{(chain?.strikePricesPaise ?? []).map((strike) => {
              const call = contracts.find((item) => item.optionType === 'CE' && item.strikePricePaise === strike)
              const put = contracts.find((item) => item.optionType === 'PE' && item.strikePricePaise === strike)
              const callQuote = call ? quotes.get(call.id) : undefined
              const putQuote = put ? quotes.get(put.id) : undefined
              const callIv = call && callQuote ? safeImpliedVolatility(call, callQuote, riskFreeRate) : null
              const putIv = put && putQuote ? safeImpliedVolatility(put, putQuote, riskFreeRate) : null
              const atm = strike === chain?.atmStrikePricePaise
              return <tr key={strike} className={atm ? 'atm-row' : ''}>
                <td><button className="chain-price-button" onClick={() => call && setSelectedContractId(call.id)}>{callQuote?.bidPricePaise ? moneyPaise(callQuote.bidPricePaise) : '—'}</button></td>
                <td><button className="chain-price-button" onClick={() => call && setSelectedContractId(call.id)}>{callQuote?.askPricePaise ? moneyPaise(callQuote.askPricePaise) : '—'}</button></td>
                <td>{callIv === null ? '—' : `${(callIv * 100).toFixed(1)}%`}</td>
                <td>{callQuote?.valuation.greeks.delta.toFixed(3) ?? '—'}</td>
                <td><button className="strike-select" onClick={() => setSelectedContractId(call?.id ?? '')}>{moneyPaise(strike)}{atm ? <small>ATM</small> : null}</button></td>
                <td>{putQuote?.valuation.greeks.delta.toFixed(3) ?? '—'}</td>
                <td>{putIv === null ? '—' : `${(putIv * 100).toFixed(1)}%`}</td>
                <td><button className="chain-price-button" onClick={() => put && setSelectedContractId(put.id)}>{putQuote?.bidPricePaise ? moneyPaise(putQuote.bidPricePaise) : '—'}</button></td>
                <td><button className="chain-price-button" onClick={() => put && setSelectedContractId(put.id)}>{putQuote?.askPricePaise ? moneyPaise(putQuote.askPricePaise) : '—'}</button></td>
              </tr>
            })}</tbody>
          </table>
        </div>
        <p className="muted small options-disclaimer">Theoretical premiums and Greeks use the project's Black–Scholes model. Bid/ask spreads are deterministic simulation assumptions, not live exchange liquidity.</p>
      </section>

      <aside className="panel option-ticket">
        <div className="panel-heading"><div><h2>Option order ticket</h2><p>Preview and route through the options engine</p></div></div>
        <div className="ticket-contract"><span className="eyebrow">{selectedContract?.optionType ?? '—'} · {selectedContract ? moneyPaise(selectedContract.strikePricePaise) : 'No contract'}</span><strong>{selectedQuote ? moneyPaise(selectedQuote.midPricePaise) : '—'}</strong><small>{selectedQuote ? `Bid ${selectedQuote.bidPricePaise ? moneyPaise(selectedQuote.bidPricePaise) : '—'} · Ask ${selectedQuote.askPricePaise ? moneyPaise(selectedQuote.askPricePaise) : '—'}` : 'Select a contract from the chain'}</small></div>
        {selectedQuote && <div className="option-greeks-grid"><span>Delta <b>{selectedQuote.valuation.greeks.delta.toFixed(3)}</b></span><span>Gamma <b>{selectedQuote.valuation.greeks.gamma.toFixed(5)}</b></span><span>Theta/day <b>{moneyPaise(Math.round(selectedQuote.valuation.greeks.thetaPerDayPaise))}</b></span><span>Vega/1% <b>{moneyPaise(Math.round(selectedQuote.valuation.greeks.vegaPerVolatilityPointPaise))}</b></span></div>}
        <label>Action<select value={ticketAction} onChange={(event) => { setTicketAction(event.target.value as TicketAction); setPositionId('') }}><option value="open-long">Buy to open (long)</option><option value="open-short">Sell to open (short)</option><option value="close-long">Sell to close (long)</option><option value="close-short">Buy to close (short)</option></select></label>
        {ticketAction.startsWith('close-') && <label>Position<select value={positionId} onChange={(event) => setPositionId(event.target.value)}><option value="">Select position</option>{openPositions.filter((position) => position.side === (ticketAction === 'close-long' ? 'long' : 'short') && position.contract.id === selectedContract?.id).map((position) => <option key={position.positionId} value={position.positionId}>{position.positionId} · {position.lots} lots</option>)}</select></label>}
        <div className="ticket-two-cols"><label>Lots<input type="number" min="1" step="1" value={lotsInput} onChange={(event) => setLotsInput(event.target.value)}/></label><label>Order type<select value={orderMode} onChange={(event) => setOrderMode(event.target.value as OrderMode)}><option value="market">Market</option><option value="limit" disabled={ticketAction === 'close-short'}>Limit</option></select></label></div>
        {orderMode === 'limit' && <label>Limit premium (₹)<input type="number" min="0.05" step="0.05" value={limitPremiumInput} onChange={(event) => setLimitPremiumInput(event.target.value)} placeholder="Enter premium"/></label>}
        <div className="ticket-estimate"><span>Estimated premium value</span><b>{moneyPaise(estimatedNotional)}</b><small>{lots > 0 && selectedContract ? `${lots * selectedContract.lotSize} underlying units · excludes fees` : 'Enter lots to calculate'}</small></div>
        <button className="primary-button full-width" disabled={!selectedContract || selectedQuote?.status !== 'active'} onClick={submitOrder}>{orderMode === 'market' ? 'Execute market trade' : 'Place limit order'}</button>
        {notice && <p className="notice-message" role="status">{notice}</p>}
        {error && <p className="error-message" role="alert">{error}</p>}
        <p className="muted small">Market trades execute immediately at the engine's side-aware simulated bid/ask. Limit orders wait for eligible simulated fills. Short positions reserve margin.</p>
      </aside>
    </div>

    <section className="panel options-underlying-chart">
      <div className="panel-heading"><div><h2>Underlying analysis</h2><p>{stock.symbol} price history and selected instrument context</p></div></div>
      <InteractiveCandlestickChart panel={chartPanel} state={controller} onConfigChange={() => undefined}/>
    </section>

    <section className="panel options-account-panel">
      <div className="panel-heading"><div><h2>Options account</h2><p>Positions, order lifecycle and executed trades</p></div><div className="options-tabs">{tabButton('positions', 'Positions')}{tabButton('orders', 'Orders')}{tabButton('trades', 'Trades')}{tabButton('strategies', 'Strategies')}</div></div>
      {activeTab === 'positions' && <div className="terminal-table-wrap"><table className="terminal-table"><thead><tr><th>Contract</th><th>Side</th><th>Lots</th><th>Avg premium</th><th>Mark</th><th>Unrealised P&L</th><th>Margin</th></tr></thead><tbody>{openPositions.map((position) => {
        const mark = markPosition(position)
        return <tr key={position.positionId}><td>{controller.game.stocks.find((item) => item.id === position.contract.underlyingStockId)?.symbol} {position.contract.optionType} {moneyPaise(position.contract.strikePricePaise)}</td><td>{position.side.toUpperCase()}</td><td>{position.lots}</td><td>{moneyPaise(position.averageEntryPremiumPaise ?? 0)}</td><td>{mark ? moneyPaise(mark.mark.midPricePaise) : '—'}</td><td className={mark && mark.pnl >= 0 ? 'positive-text' : 'negative-text'}>{mark ? moneyPaise(mark.pnl) : '—'}</td><td>{moneyPaise(position.marginReservedPaise ?? 0)}</td></tr>
      })}</tbody></table>{openPositions.length === 0 && <p className="muted table-empty">No open options positions. Select a contract to place your first simulated trade.</p>}</div>}
      {activeTab === 'orders' && <div className="terminal-table-wrap"><table className="terminal-table"><thead><tr><th>Order</th><th>Contract</th><th>Side</th><th>Lots</th><th>Limit</th><th>Filled</th><th>Status</th><th>Action</th></tr></thead><tbody>{(controller.optionOrders ?? []).slice().reverse().map((order) => <tr key={order.id}><td>{order.id}</td><td>{order.contract.optionType} {moneyPaise(order.contract.strikePricePaise)}</td><td>{order.side.toUpperCase()}</td><td>{order.lots}</td><td>{moneyPaise(order.limitPricePaise)}</td><td>{order.filledLots}/{order.lots}</td><td><span className={`order-status ${order.status}`}>{order.status}</span></td><td>{order.status === 'pending' ? <><button className="table-action" onClick={() => { setEditingOrderId(order.id); setEditingOrderLots(String(order.lots)); setEditingOrderPrice((order.limitPricePaise / 100).toFixed(2)) }}>Edit</button> <button className="table-action" onClick={() => { try { cancelOptionOrder(order.id); setNotice(`Cancelled ${order.id}.`); setError('') } catch (caught) { setError(caught instanceof Error ? caught.message : 'Cancel failed.') } }}>Cancel</button></> : order.status === 'partially-filled' ? <button className="table-action" onClick={() => { try { cancelOptionOrder(order.id); setNotice(`Cancelled remaining lots on ${order.id}.`) } catch (caught) { setError(caught instanceof Error ? caught.message : 'Cancel failed.') } }}>Cancel remainder</button> : '—'}</td></tr>)}</tbody></table>{(controller.optionOrders ?? []).length === 0 && <p className="muted table-empty">No option orders yet.</p>}</div>}
      {activeTab === 'orders' && editingOrderId && <div className="option-order-editor"><b>Modify pending order · {editingOrderId}</b><div className="ticket-two-cols"><label>Lots<input type="number" min="1" step="1" value={editingOrderLots} onChange={(event) => setEditingOrderLots(event.target.value)}/></label><label>Limit premium (₹)<input type="number" min="0.05" step="0.05" value={editingOrderPrice} onChange={(event) => setEditingOrderPrice(event.target.value)}/></label></div><div className="options-editor-actions"><button className="secondary-button" onClick={() => setEditingOrderId('')}>Discard</button><button className="primary-button" onClick={() => { try { const nextLots = Number(editingOrderLots); const nextPrice = Math.round(Number(editingOrderPrice) * 100); if (!Number.isSafeInteger(nextLots) || nextLots <= 0 || !Number.isSafeInteger(nextPrice) || nextPrice <= 0) throw new Error('Enter valid lots and limit premium.'); modifyOptionOrder(editingOrderId, { lots: nextLots, limitPricePaise: nextPrice }); setNotice(`Updated ${editingOrderId}.`); setEditingOrderId(''); setError('') } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to modify order.') } }}>Save changes</button></div></div>}
      {activeTab === 'trades' && <div className="terminal-table-wrap"><table className="terminal-table"><thead><tr><th>Execution</th><th>Contract</th><th>Action</th><th>Lots</th><th>Premium</th><th>Realised P&L</th><th>Tick</th></tr></thead><tbody>{optionsAccount.optionTradeLedger.slice().reverse().map((fill) => <tr key={fill.tradeId}><td>{fill.tradeId}</td><td>{fill.contractId}</td><td>{fill.action.toUpperCase()}</td><td>{fill.lots}</td><td>{moneyPaise(fill.premiumPaise)}</td><td className={fill.realisedPnlPaise >= 0 ? 'positive-text' : 'negative-text'}>{moneyPaise(fill.realisedPnlPaise)}</td><td>{formatIST(fill.executedAtTick)}</td></tr>)}</tbody></table>{optionsAccount.optionTradeLedger.length === 0 && <p className="muted table-empty">No option executions recorded yet.</p>}</div>}
      {activeTab === 'strategies' && <div className="strategy-builder">
        <div className="strategy-builder-controls"><label>Strategy<select value={strategyId} onChange={(event) => setStrategyId(event.target.value)}>{OPTION_STRATEGIES.map((strategy) => <option key={strategy.id} value={strategy.id}>{strategy.label}</option>)}</select></label><p className="muted small">{OPTION_STRATEGIES.find((strategy) => strategy.id === strategyId)?.description}</p></div>
        <div className="strategy-legs">{strategyLegs.map((leg, index) => <span key={`${leg.optionType}-${leg.strikePricePaise}-${index}`} className="strategy-leg">{leg.side.toUpperCase()} {leg.optionType} {moneyPaise(leg.strikePricePaise)} · {moneyPaise(leg.premiumPaise)}</span>)}</div>
        <StrategyPayoff legs={strategyLegs} spotPricePaise={spotPaise}/>
        <div className="strategy-builder-fields">
          <label className="terminal-field">Strategy name<input value={strategyNameInput} onChange={(event) => setStrategyNameInput(event.target.value)}/></label>
          <label className="terminal-field">Lots per leg<input type="number" min="1" step="1" value={strategyLotsInput} onChange={(event) => setStrategyLotsInput(event.target.value)}/></label>
          <button className="secondary-button" onClick={submitMultiLegStrategy}>Submit multi-leg strategy</button>
        </div>
        <p className="muted small">Legs are submitted as separate limit orders, not an atomic exchange combo. One leg may fill before another; use the recovery controls if the plan becomes unbalanced.</p>
        {controller.advancedTrading?.optionStrategyPlans.map((plan) => <div className="panel" key={plan.id}>
          <div className="panel-heading"><div><h3>{plan.name}</h3><p>{plan.id} · {plan.status.toUpperCase()} · updated {formatIST(plan.updatedAt)}</p></div></div>
          <div className="strategy-legs">{plan.legs.map((leg) => <span className="strategy-leg" key={leg.id}>{leg.id}: {leg.side.toUpperCase()} {leg.contract.optionType} {moneyPaise(leg.contract.strikePricePaise)} · {leg.filledLots}/{leg.lots} lots · {leg.status}</span>)}</div>
          {plan.recoveryReason && <p className="terminal-error">{plan.recoveryReason}</p>}
          {(plan.status === 'working' || plan.status === 'partially-filled' || plan.status === 'recovery-required') && <div className="strategy-builder-fields">
            <button className="secondary-button" onClick={() => { try { recoverOptionStrategyPlan(plan.id, 'cancel'); setNotice(`Remaining orders cancelled for ${plan.name}. Check whether any filled exposure needs unwinding.`); setError('') } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to cancel strategy legs.') } }}>Cancel remaining legs</button>
            {plan.status === 'recovery-required' && <button className="secondary-button" onClick={() => { try { recoverOptionStrategyPlan(plan.id, 'unwind'); setNotice(`Recovery attempt completed or updated for ${plan.name}. Review the latest plan status.`); setError('') } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to unwind strategy exposure.') } }}>Unwind filled exposure</button>}
          </div>}
        </div>)}
      </div>}
    </section>
    <p className="muted small options-disclaimer">Educational simulation only. Black–Scholes assumes European exercise and no dividends. Risk-free rate is a configurable simulation assumption. The spread, volatility and lot-size conventions are model inputs, not live exchange quotes or investment recommendations.</p>
  </main>
}
