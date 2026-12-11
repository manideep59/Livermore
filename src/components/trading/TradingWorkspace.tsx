import { useMemo, useState, useEffect, useRef } from 'react'
import type { OrderType } from '../../engine/trading/orders'
import { formatIST } from '../../engine/clock'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import { InteractiveCandlestickChart } from '../dashboard/InteractiveCandlestickChart'
import { executeAgainstDepth, generateMarketDepth } from '../../engine/market/depth'
import { MarketDepthPanel } from '../market/MarketDepthPanel'
import { AdvancedTradingPanel } from './AdvancedTradingPanel'

function rupees(value: number): string {
  return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function moneyPaise(value: number): string { return rupees(value / 100) }

export function TradingWorkspace() {
  const controller = useSimulationStore((state) => state.controller)
  const placeOrder = useSimulationStore((state) => state.placeOrder)
  const cancelOrder = useSimulationStore((state) => state.cancelOrder)
  const addOcoProtection = useSimulationStore((state) => state.addOcoProtection)
  const [selectedId, setSelectedId] = useState<number>(0)
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [orderType, setOrderType] = useState<OrderType>('market')
  const [quantity, setQuantity] = useState('1')
  const [limitPrice, setLimitPrice] = useState('')
  const [stopLoss, setStopLoss] = useState('')
  const [target, setTarget] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState<'orders' | 'trades' | 'automation'>('orders')
  const [filter, setFilter] = useState('')
  const previousFillCount = useRef<number | null>(null)

  const stock = controller?.game.stocks.find((item) => item.id === selectedId) ?? controller?.game.stocks[0]
  const quote = controller?.game.quotes.find((item) => item.stockId === stock?.id)
  const holding = stock ? controller?.tradingAccount.portfolio.holdings[String(stock.id)] : undefined
  const account = controller?.tradingAccount
  const availableCash = account ? account.wallet.cashBalancePaise - account.wallet.reservedCashPaise : 0
  const qty = Number(quantity)
  const limitPaise = Math.round(Number(limitPrice) * 100)
  const referencePrice = quote?.price ?? 0
  const previewPrice = orderType === 'limit' && Number.isFinite(limitPaise) && limitPaise > 0 ? limitPaise / 100 : referencePrice
  const filteredStocks = useMemo(() => controller?.game.stocks.filter((item) => `${item.symbol} ${item.name} ${item.sector}`.toLowerCase().includes(filter.toLowerCase())) ?? [], [controller, filter])
  const depth = stock && quote && controller
    ? generateMarketDepth(controller.game.seed, stock, Math.round(quote.price * 100), controller.game.tick)
    : null
  const depthPreview = depth && Number.isSafeInteger(qty) && qty > 0
    ? executeAgainstDepth({ depth, side, quantity: qty, ...(orderType === 'limit' && Number.isSafeInteger(limitPaise) && limitPaise > 0 ? { limitPricePaise: limitPaise } : {}) })
    : null
  const estimatedNotionalPaise = depthPreview?.notionalPaise ?? (Number.isSafeInteger(qty) && qty > 0 ? Math.round(previewPrice * 100) * qty : 0)
  const panel = {
    id: 'terminal-selected-chart', type: 'candlestick' as const, title: `${stock?.symbol ?? 'Select instrument'} · Price chart`,
    source: 'selected-stock' as const, visible: true, stockId: stock?.id, timeframe: '1m' as const, indicators: [],
  }

  useEffect(() => {
    const fills = controller?.tradingAccount.ledger ?? []
    if (previousFillCount.current === null) {
      previousFillCount.current = fills.length
      return
    }
    if (fills.length > previousFillCount.current) {
      const fill = fills[fills.length - 1]
      const filledStock = controller?.game.stocks.find((item) => item.id === fill.stockId)
      setNotice(`${fill.side.toUpperCase()} filled: ${fill.quantity} ${filledStock?.symbol ?? 'shares'} at ${moneyPaise(fill.pricePaise)}.`)
      setError('')
    }
    previousFillCount.current = fills.length
  }, [controller?.tradingAccount.ledger, controller?.game.stocks])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') { event.preventDefault(); setSide('buy') }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); setSide('sell') }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  if (!controller || !stock || !quote || !account) return <main className="page-content"><p className="muted">Initialising trading terminal…</p></main>

  const submit = () => {
    setError('')
    setNotice('')
    try {
      if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Enter a valid whole-share quantity.')
      if (orderType === 'limit' && (!Number.isSafeInteger(limitPaise) || limitPaise <= 0)) throw new Error('Enter a valid limit price.')
      if (side === 'buy' && orderType === 'market' && estimatedNotionalPaise > availableCash) throw new Error('Insufficient available cash for this estimated market order.')
      if (side === 'sell' && qty > (holding?.quantity ?? 0)) throw new Error('You do not own enough shares to place this sell order.')
      const id = placeOrder({
        stockId: stock.id, side, type: orderType, quantity: qty,
        ...(orderType === 'limit' ? { limitPricePaise: limitPaise } : {}),
      })
      setNotice(`Order ${id} accepted into the order book. It is not yet confirmed as filled.`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to place order.')
    }
  }

  const addProtection = () => {
    setError('')
    setNotice('')
    try {
      const sl = Math.round(Number(stopLoss) * 100)
      const tp = Math.round(Number(target) * 100)
      const held = holding?.quantity ?? 0
      if (!Number.isSafeInteger(qty) || qty <= 0 || qty > held) throw new Error('Protection quantity must be within your available holding.')
      if (!Number.isSafeInteger(sl) || sl <= 0 || !Number.isSafeInteger(tp) || tp <= 0) throw new Error('Enter valid stop-loss and target prices.')
      if (sl >= quote.price * 100 || tp <= quote.price * 100) throw new Error('Stop-loss must be below and target above the current price.')
      addOcoProtection({ stockId: stock.id, quantity: qty, stopLossPaise: sl, targetPaise: tp })
      setNotice('OCO protection added. The stop-loss and target share one reserved quantity; the first trigger cancels its pair.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to add protection.')
    }
  }

  const pendingOrders = account.orders.filter((order) => order.status === 'pending' || order.status === 'partially-filled')
  const ledger = [...account.ledger].reverse()
  const selectedRules = account.automationRules.filter((rule) => rule.stockId === stock.id)
  const allOptionOrders = controller.optionOrders ?? []

  return <main className="page-content trading-terminal">
    <div className="page-intro">
      <div><p className="eyebrow">LIVERMORE EXECUTION DESK</p><h1>Trading terminal</h1><p className="muted">Research, preview and submit simulated stock orders. Execution is controlled by the market engine.</p></div>
      <div className="session-pill"><span className="status-dot"/> SIMULATED · {formatIST(controller.game.tick)}</div>
    </div>
    <div className="terminal-top-stats">
      <div className="stat-card panel"><span>Available cash</span><strong>{moneyPaise(availableCash)}</strong><small>After pending reservations</small></div>
      <div className="stat-card panel"><span>Selected price</span><strong>{rupees(quote.price)}</strong><small>{stock.symbol} · {stock.sector}</small></div>
      <div className="stat-card panel"><span>Owned quantity</span><strong>{holding?.quantity ?? 0}</strong><small>{stock.symbol} shares</small></div>
      <div className="stat-card panel"><span>Pending stock orders</span><strong>{pendingOrders.length}</strong><small>{allOptionOrders.filter((order) => order.status === 'pending' || order.status === 'partially-filled').length} option orders</small></div>
    </div>
    <div className="terminal-layout">
      <section className="panel terminal-watchlist">
        <div className="panel-heading"><div><h2>Market watch</h2><p>Choose an instrument</p></div><span className="muted small">{filteredStocks.length} symbols</span></div>
        <input className="terminal-search" aria-label="Search instruments" placeholder="Search symbol or sector…" value={filter} onChange={(event) => setFilter(event.target.value)}/>
        <div className="terminal-watchlist-items">
          {filteredStocks.map((item) => {
            const q = controller.game.quotes.find((entry) => entry.stockId === item.id)
            const active = item.id === stock.id
            const change = q ? ((q.price - q.prevClose) / q.prevClose) * 100 : 0
            return <button key={item.id} className={`watchlist-row ${active ? 'active' : ''}`} onClick={() => setSelectedId(item.id)}>
              <span><b>{item.symbol}</b><small>{item.name}</small></span>
              <span className="watchlist-quote"><b>{q ? rupees(q.price) : '—'}</b><small className={change >= 0 ? 'positive-text' : 'negative-text'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</small></span>
            </button>
          })}
        </div>
      </section>
      <section className="terminal-main-column">
        <div className="panel terminal-instrument">
          <div><p className="eyebrow">{stock.sector} · {stock.capTier.toUpperCase()} CAP</p><h2>{stock.name} <span className="muted">{stock.symbol}</span></h2><p className="muted small">ID {stock.id} · Simulated quote · Prev close {rupees(quote.prevClose)}</p></div>
          <div className="instrument-price"><strong>{rupees(quote.price)}</strong><span className={quote.price >= quote.prevClose ? 'positive-text' : 'negative-text'}>{quote.price >= quote.prevClose ? '+' : ''}{(((quote.price - quote.prevClose) / quote.prevClose) * 100).toFixed(2)}%</span></div>
        </div>
        <div className="panel terminal-chart"><InteractiveCandlestickChart panel={panel} state={controller} onConfigChange={() => undefined}/></div>
        {depth && <MarketDepthPanel depth={depth} title={`${stock.symbol} · Market depth`}/>}
        <section className="panel terminal-data-panel">
          <div className="panel-heading"><div><h2>Order activity</h2><p>Stock orders, executions and automation for this account</p></div>
            <div className="terminal-tabs">
              <button className={activeTab === 'orders' ? 'selected' : ''} onClick={() => setActiveTab('orders')}>Orders</button>
              <button className={activeTab === 'trades' ? 'selected' : ''} onClick={() => setActiveTab('trades')}>Trades</button>
              <button className={activeTab === 'automation' ? 'selected' : ''} onClick={() => setActiveTab('automation')}>Automation</button>
            </div>
          </div>
          {activeTab === 'orders' && <div className="terminal-table-wrap"><table className="terminal-table"><thead><tr><th>Instrument</th><th>Side</th><th>Type</th><th>Qty</th><th>Status</th><th>Action</th></tr></thead><tbody>{account.orders.slice().reverse().map((order) => { const item = controller.game.stocks.find((entry) => entry.id === order.stockId); return <tr key={order.id}><td>{item?.symbol ?? order.stockId}</td><td className={order.side === 'buy' ? 'positive-text' : 'negative-text'}>{order.side.toUpperCase()}</td><td>{order.type.toUpperCase()}</td><td>{order.filledQuantity ?? 0}/{order.quantity}</td><td><span className={`order-status ${order.status}`}>{order.status}</span></td><td>{order.status === 'pending' || order.status === 'partially-filled' ? <button className="table-action" onClick={() => { try { cancelOrder(order.id); setNotice(`Cancelled remaining quantity on ${order.id}.`); setError('') } catch (caught) { setError(caught instanceof Error ? caught.message : 'Cancellation failed.') } }}>Cancel remainder</button> : order.fillPricePaise ? moneyPaise(order.fillPricePaise) : '—'}</td></tr> })}</tbody></table>{account.orders.length === 0 && <p className="muted table-empty">No stock orders yet.</p>}</div>}
          {activeTab === 'trades' && <div className="terminal-table-wrap"><table className="terminal-table"><thead><tr><th>Time</th><th>Instrument</th><th>Side</th><th>Qty</th><th>Execution price</th><th>Slippage</th><th>Notional</th></tr></thead><tbody>{ledger.map((fill) => <tr key={fill.fillId ?? `${fill.orderId}-${fill.executedAt}`}><td>{formatIST(fill.executedAt)}</td><td>{controller.game.stocks.find((item) => item.id === fill.stockId)?.symbol ?? fill.stockId}</td><td className={fill.side === 'buy' ? 'positive-text' : 'negative-text'}>{fill.side.toUpperCase()}</td><td>{fill.quantity}</td><td>{moneyPaise(fill.pricePaise)}</td><td>{fill.slippagePaise !== undefined ? moneyPaise(fill.slippagePaise) : '—'}</td><td>{moneyPaise(fill.notionalPaise)}</td></tr>)}</tbody></table>{ledger.length === 0 && <p className="muted table-empty">No completed executions yet. Market orders execute on a subsequent market-processing tick.</p>}</div>}
          {activeTab === 'automation' && <div className="automation-list">{selectedRules.map((rule) => <div className="automation-row" key={rule.id}><span><b>{rule.type.replace('-', ' ').toUpperCase()}</b><small>{rule.quantity} shares · {rule.status}</small></span><strong>{moneyPaise(rule.type === 'stop-loss' ? rule.triggerPricePaise : rule.type === 'take-profit' ? rule.targetPricePaise : rule.stopPricePaise)}</strong></div>)}{selectedRules.length === 0 && <p className="muted">No active or historical automation rules for {stock.symbol}.</p>}</div>}
        </section>
      </section>
      <aside className="panel terminal-ticket">
        <div className="panel-heading"><div><h2>Order ticket</h2><p>Stock · NSE-style simulated market</p></div><span className="muted small">Ctrl+B / Ctrl+S</span></div>
        <div className="trade-side-toggle"><button className={side === 'buy' ? 'buy selected' : 'buy'} onClick={() => setSide('buy')}>BUY</button><button className={side === 'sell' ? 'sell selected' : 'sell'} onClick={() => setSide('sell')}>SELL</button></div>
        <label className="terminal-field">Order type<select value={orderType} onChange={(event) => setOrderType(event.target.value as OrderType)}><option value="market">Market</option><option value="limit">Limit</option></select></label>
        <label className="terminal-field">Quantity (shares)<input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)}/></label>
        {orderType === 'limit' && <label className="terminal-field">Limit price (₹)<input type="number" min="0.05" step="0.05" value={limitPrice} onChange={(event) => setLimitPrice(event.target.value)} placeholder={quote.price.toFixed(2)}/></label>}
        <div className="order-preview"><div><span>Reference price</span><b>{rupees(referencePrice)}</b></div><div><span>Estimated depth VWAP</span><b>{depthPreview?.averagePricePaise ? moneyPaise(depthPreview.averagePricePaise) : '—'}</b></div><div><span>Estimated notional</span><b>{moneyPaise(estimatedNotionalPaise)}</b></div><div><span>Visible fill capacity</span><b>{depthPreview ? `${depthPreview.filledQuantity.toLocaleString('en-IN')} / ${qty.toLocaleString('en-IN')}` : '—'}</b></div><div><span>Estimated slippage</span><b>{depthPreview?.slippagePaise !== null && depthPreview?.slippagePaise !== undefined ? moneyPaise(depthPreview.slippagePaise) : '—'}</b></div><div><span>Available cash</span><b>{moneyPaise(availableCash)}</b></div><p>Preview consumes currently displayed simulated depth. Unfilled quantity remains open for later market ticks. Market BUY reservations can be higher to cover the upper circuit; fees are not modelled.</p></div>
        <button className={`primary-button trade-submit ${side}`} onClick={submit}>Place {side} {orderType} order</button>
        <p className="muted tiny">Submitting creates a pending order. The engine determines whether and when it fills.</p>
        <div className="ticket-divider"/>
        <div className="panel-heading"><div><h3>Bracket protection</h3><p>Stop-loss + target (OCO)</p></div></div>
        <label className="terminal-field">Stop-loss price (₹)<input type="number" min="0.05" step="0.05" value={stopLoss} onChange={(event) => setStopLoss(event.target.value)} placeholder="Below current price"/></label>
        <label className="terminal-field">Target price (₹)<input type="number" min="0.05" step="0.05" value={target} onChange={(event) => setTarget(event.target.value)} placeholder="Above current price"/></label>
        <button className="secondary-button full-width" disabled={!holding?.quantity} onClick={addProtection}>Add OCO to {stock.symbol}</button>
        {notice && <p className="terminal-notice" role="status">{notice}</p>}
        {error && <p className="terminal-error" role="alert">{error}</p>}
      </aside>
    </div>
    <AdvancedTradingPanel stockId={Number(stock.id)} />
  </main>
}
