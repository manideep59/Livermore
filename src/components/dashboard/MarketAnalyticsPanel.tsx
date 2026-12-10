import { useMemo, useState } from 'react'
import type { SimulationControllerState } from '../../engine/controller'
import { selectMarketAnalytics, selectStockCandles } from '../../features/dashboard/marketAnalytics'

function signed(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}

export function MarketAnalyticsPanel({ state }: { state: SimulationControllerState }) {
  const data = useMemo(() => selectMarketAnalytics(state), [state])
  const [selectedStockId, setSelectedStockId] = useState<number | null>(null)
  const selectedStock = selectedStockId === null ? null : data.stocks.find((row) => row.stock.id === selectedStockId) ?? null
  const selectedCandles = selectedStock ? selectStockCandles(state, selectedStock.stock.id) : []
  return <section className="market-analytics-section">
    <div className="section-heading"><div><h2>Market intelligence</h2><p className="muted">Daily performance, sector rotation and actual simulated trading activity.</p></div></div>
    <div className="analytics-overview-grid">
      <section className="panel analytics-card"><span>Market breadth</span><strong>{data.advancers} <i className="positive-text">▲</i> / {data.decliners} <i className="negative-text">▼</i></strong><small>{data.unchanged} unchanged · {data.stocks.length} companies</small><div className="breadth-bar"><span style={{ width: `${data.stocks.length ? data.advancers / data.stocks.length * 100 : 0}%` }}/><span style={{ width: `${data.stocks.length ? data.unchanged / data.stocks.length * 100 : 0}%` }}/></div></section>
      <section className="panel analytics-card"><span>Recorded market volume</span><strong>{data.totalVolume.toLocaleString('en-IN')}</strong><small>Shares across current-session 1-minute candles</small></section>
      <section className="panel analytics-card"><span>Daily benchmark move</span><strong className={data.benchmarkChangePercent >= 0 ? 'positive-text' : 'negative-text'}>{signed(data.benchmarkChangePercent)}</strong><small>Equal-weighted constituent returns</small></section>
    </div>
    <div className="analytics-two-column">
      <section className="panel analytics-list"><div className="panel-heading"><div><h3>Sector performance</h3><p>Equal-weighted daily change by sector</p></div></div>
        {data.sectors.map((sector) => <div className="sector-row" key={sector.sector}><div><b>{sector.sector}</b><small>{sector.constituents} companies · {sector.volume.toLocaleString('en-IN')} shares</small></div><strong className={sector.averageChangePercent >= 0 ? 'positive-text' : 'negative-text'}>{signed(sector.averageChangePercent)}</strong></div>)}
      </section>
      <section className="panel analytics-list"><div className="panel-heading"><div><h3>Most active companies</h3><p>Ranked by recorded current-session volume</p></div></div>
        {data.mostActive.map((row) => <div className="sector-row" key={row.stock.id}><div><b>{row.stock.symbol}</b><small>{row.stock.name}</small></div><strong>{row.dayVolume.toLocaleString('en-IN')}</strong></div>)}
      </section>
    </div>
    <section className="panel company-table-panel"><div className="panel-heading"><div><h3>Company market board</h3><p>All simulated constituents · sorted by daily performance</p></div></div><div className="company-table-wrap"><table className="company-table"><thead><tr><th>Company</th><th>Sector</th><th>Last price</th><th>Day change</th><th>Day volume</th><th>Day range</th></tr></thead><tbody>
      {[...data.stocks].sort((a,b) => b.dayChangePercent-a.dayChangePercent).map((row) => <tr key={row.stock.id}><td><button className="company-symbol-button" onClick={() => setSelectedStockId(row.stock.id)}><b>{row.stock.symbol}</b><small>{row.stock.name}</small></button></td><td>{row.stock.sector}</td><td>₹{row.quote.price.toFixed(2)}</td><td className={row.dayChangePercent >= 0 ? 'positive-text' : 'negative-text'}>{signed(row.dayChangePercent)}</td><td>{row.dayVolume.toLocaleString('en-IN')}</td><td>{row.intradayRangePercent.toFixed(2)}%</td></tr>)}
    </tbody></table></div></section>
    {selectedStock && <section className="panel company-detail-panel"><div className="panel-heading"><div><h3>{selectedStock.stock.name} ({selectedStock.stock.symbol})</h3><p>{selectedStock.stock.sector} · {selectedStock.stock.capTier} cap</p></div><button className="secondary-button" onClick={() => setSelectedStockId(null)}>Close details</button></div><div className="company-detail-grid"><div><small>Last traded price</small><strong>₹{selectedStock.quote.price.toFixed(2)}</strong></div><div><small>Day change</small><strong className={selectedStock.dayChangePercent >= 0 ? 'positive-text' : 'negative-text'}>{signed(selectedStock.dayChangePercent)}</strong></div><div><small>Market capitalisation</small><strong>₹{selectedStock.stock.marketCapCr.toLocaleString('en-IN')} Cr</strong></div><div><small>Beta</small><strong>{selectedStock.stock.beta.toFixed(2)}</strong></div><div><small>Annual volatility assumption</small><strong>{(selectedStock.stock.annualVol * 100).toFixed(1)}%</strong></div><div><small>Recorded 1-minute candles</small><strong>{selectedCandles.length}</strong></div></div><p className="muted small">{selectedCandles.length ? `Latest candle close: ₹${selectedCandles[selectedCandles.length - 1].close.toFixed(2)} · Session volume: ${selectedStock.dayVolume.toLocaleString('en-IN')} shares` : 'No intraday candles recorded yet. Advance the simulation during market hours to build price history.'}</p></section>}
  </section>
}
