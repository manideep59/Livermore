import { useMemo, useState } from 'react'
import type { SimulationControllerState } from '../../engine/controller'
import { formatIST } from '../../engine/clock'
import { selectPortfolioAnalytics } from '../../features/portfolio/portfolioAnalytics'

function money(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function signedMoney(paise: number): string {
  return `${paise > 0 ? '+' : paise < 0 ? '−' : ''}${money(Math.abs(paise))}`
}
function dateLabel(tick: number): string { return formatIST(tick) }

export function PortfolioWorkspace({ state, onExplore }: { state: SimulationControllerState; onExplore: () => void }) {
  const analytics = useMemo(() => selectPortfolioAnalytics(state), [state])
  const [tab, setTab] = useState<'orders' | 'trades'>('orders')
  const hasActivity = analytics.holdings.length > 0 || analytics.orders.length > 0 || analytics.trades.length > 0
  const pnlClass = analytics.totalPnlPaise >= 0 ? 'positive-text' : 'negative-text'

  return <main className="page-content portfolio-page">
    <div className="page-intro"><div><p className="eyebrow">YOUR INVESTMENT JOURNEY</p><h1>Portfolio</h1><p className="muted">Your simulated account, holdings and execution history.</p></div><div className="session-pill"><span className="status-dot"/> SIMULATED ACCOUNT</div></div>
    <section className="portfolio-value-card panel">
      <div><span className="muted">Stock account value</span><strong className="portfolio-total-value">{money(analytics.stockAccountValuePaise)}</strong><span className={pnlClass}>{signedMoney(analytics.totalPnlPaise)} ({analytics.returnPercent >= 0 ? '+' : ''}{analytics.returnPercent.toFixed(2)}%) total stock P&amp;L</span></div>
      <div className="portfolio-value-meta"><span>Starting capital <b>{money(analytics.startingCapitalPaise)}</b></span><span>Cash + stock holdings <b>{money(analytics.stockAccountValuePaise)}</b></span><small>Options position market values are shown separately and are not included in this stock-account valuation.</small></div>
    </section>
    <div className="portfolio-stat-grid">
      <div className="stat-card panel"><span>Available cash</span><strong>{money(analytics.availableCashPaise)}</strong><small>Excludes reserved order funds</small></div>
      <div className="stat-card panel"><span>Reserved cash</span><strong>{money(analytics.reservedCashPaise)}</strong><small>Pending buy orders</small></div>
      <div className="stat-card panel"><span>Holdings value</span><strong>{money(analytics.holdingsValuePaise)}</strong><small>{analytics.holdings.length} active holdings</small></div>
      <div className="stat-card panel"><span>Realised P&amp;L</span><strong className={analytics.realisedPnlPaise >= 0 ? 'positive-text' : 'negative-text'}>{signedMoney(analytics.realisedPnlPaise)}</strong><small>Completed stock sales</small></div>
    </div>
    <section className="panel portfolio-section"><div className="panel-heading"><div><h2>Holdings</h2><p>Live values use the latest simulated market quotes.</p></div></div>
      {analytics.holdings.length ? <div className="company-table-wrap"><table className="company-table portfolio-table"><thead><tr><th>Instrument</th><th>Qty</th><th>Avg. cost</th><th>LTP</th><th>Invested</th><th>Market value</th><th>Unrealised P&amp;L</th></tr></thead><tbody>{analytics.holdings.map((holding) => <tr key={holding.stockId}><td><b>{holding.symbol}</b><small>{holding.companyName} · {holding.sector}</small></td><td>{holding.quantity.toLocaleString('en-IN')}</td><td>{money(holding.averageCostPaise)}</td><td>{money(holding.currentPricePaise)}</td><td>{money(holding.investedPaise)}</td><td>{money(holding.marketValuePaise)}</td><td className={holding.unrealisedPnlPaise >= 0 ? 'positive-text' : 'negative-text'}>{signedMoney(holding.unrealisedPnlPaise)}<small>{holding.returnPercent >= 0 ? '+' : ''}{holding.returnPercent.toFixed(2)}%</small></td></tr>)}</tbody></table></div> : <div className="portfolio-empty"><strong>Your portfolio is waiting</strong><p>You haven't completed a stock trade yet. Explore companies and place your first simulated order when you're ready.</p><button className="primary-button" onClick={onExplore}>Explore markets</button></div>}
    </section>
    <div className="portfolio-lower-grid">
      <section className="panel portfolio-section"><div className="panel-heading"><div><h2>Sector allocation</h2><p>Based on current stock market value.</p></div></div>{analytics.allocations.length ? analytics.allocations.map((item) => <div className="allocation-row" key={item.sector}><div><b>{item.sector}</b><span>{money(item.marketValuePaise)}</span></div><strong>{item.weightPercent.toFixed(1)}%</strong><div className="allocation-track"><span style={{ width: `${item.weightPercent}%` }}/></div></div>) : <p className="muted">Sector allocation will appear after your first stock purchase.</p>}</section>
      <section className="panel portfolio-section"><div className="panel-heading"><div><h2>Open positions</h2><p>Options positions attached to this account.</p></div></div>{analytics.openOptionPositions.length ? analytics.openOptionPositions.map((position) => <div className="position-row" key={position.positionId}><div><b>{position.contract.underlyingStockId} · {position.contract.optionType.toUpperCase()} {position.contract.strikePricePaise / 100}</b><small>{position.side.toUpperCase()} · {position.lots} lots · Expiry day {position.contract.expiryDayIndex}</small></div><span className="neutral-pill">OPEN</span></div>) : <p className="muted">No open options positions.</p>}</section>
    </div>
    <section className="panel portfolio-section"><div className="portfolio-tabs"><div><h2>Orders &amp; trades</h2><p className="muted">Execution records from the trading engine.</p></div><div className="tab-buttons"><button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}>Orders ({analytics.orders.length})</button><button className={tab === 'trades' ? 'active' : ''} onClick={() => setTab('trades')}>Trades ({analytics.trades.length})</button></div></div>
      {tab === 'orders' ? analytics.orders.length ? <div className="company-table-wrap"><table className="company-table"><thead><tr><th>Order</th><th>Side</th><th>Type</th><th>Qty</th><th>Created</th><th>Status</th><th>Fill price</th></tr></thead><tbody>{analytics.orders.map((order) => { const stock = state.game.stocks.find((item) => item.id === order.stockId); return <tr key={order.id}><td><b>{stock?.symbol ?? String(order.stockId)}</b><small>{order.id}</small></td><td>{order.side.toUpperCase()}</td><td>{order.type.toUpperCase()}</td><td>{order.quantity}</td><td>{dateLabel(order.createdAt)}</td><td><span className={`order-status ${order.status}`}>{order.status.toUpperCase()}</span></td><td>{order.fillPricePaise ? money(order.fillPricePaise) : '—'}</td></tr> })}</tbody></table></div> : <p className="muted">No orders have been placed yet.</p>
      : analytics.trades.length ? <div className="company-table-wrap"><table className="company-table"><thead><tr><th>Instrument</th><th>Side</th><th>Qty</th><th>Execution price</th><th>Notional</th><th>Execution time</th></tr></thead><tbody>{analytics.trades.map((trade) => { const stock = state.game.stocks.find((item) => item.id === trade.stockId); return <tr key={`${trade.orderId}-${trade.executedAt}`}><td><b>{stock?.symbol ?? String(trade.stockId)}</b><small>{trade.orderId}</small></td><td>{trade.side.toUpperCase()}</td><td>{trade.quantity}</td><td>{money(trade.pricePaise)}</td><td>{money(trade.notionalPaise)}</td><td>{dateLabel(trade.executedAt)}</td></tr> })}</tbody></table></div> : <p className="muted">No executions recorded yet.</p>}
    </section>
    {!hasActivity && <p className="portfolio-footnote">Your starting virtual capital is available as cash. Holdings, allocations, orders and trade history will populate as you use the simulator.</p>}
  </main>
}
