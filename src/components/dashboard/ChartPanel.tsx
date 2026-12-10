import type { ChartPanelConfig } from '../../features/dashboard/dashboardStore'
import type { SimulationControllerState } from '../../engine/controller'
import { selectLivermore30 } from '../../features/dashboard/marketSelectors'
import { InteractiveCandlestickChart } from './InteractiveCandlestickChart'

export function ChartPanel({ panel, state, onExpand, onRemove, onConfigChange, onDragStart, onDrop }: {
  panel: ChartPanelConfig
  state: SimulationControllerState
  onExpand: () => void
  onRemove: () => void
  onConfigChange: (patch: Partial<Pick<ChartPanelConfig, 'stockId' | 'timeframe' | 'indicators'>>) => void
  onDragStart?: () => void
  onDrop?: () => void
}) {
  const market = selectLivermore30(state)
  const values = market.history.map((item) => item.value)
  const min = Math.min(...values, market.value)
  const max = Math.max(...values, market.value)
  const points = values.map((value, index) => {
    const y = 82 - ((value - min) / Math.max(max - min, 0.01)) * 70
    return `${(index / Math.max(values.length - 1, 1)) * 300},${y}`
  }).join(' ')
  const isPortfolioPanel = panel.type === 'portfolio-performance' || panel.type === 'risk'
  const hasPortfolio = Object.keys(state.tradingAccount.portfolio.holdings).length > 0
  const isOptionsPanel = panel.type === 'options-volatility'

  return <section
    className="panel chart-panel"
    draggable
    onDragStart={onDragStart}
    onDragOver={(event) => event.preventDefault()}
    onDrop={onDrop}
  >
    <div className="panel-heading">
      <div className="chart-panel-title"><span className="drag-handle" title="Drag to rearrange">⠿</span><div><h3>{panel.title}</h3><p>{panel.type === 'candlestick' ? 'OHLCV market data · simulated exchange' : isPortfolioPanel && !hasPortfolio ? 'Portfolio data appears after your first trade' : 'Simulated market data · 30 constituents'}</p></div></div>
      <div className="panel-tools"><button title="Expand chart" onClick={onExpand}>⛶</button><button title="Remove panel" onClick={onRemove}>×</button></div>
    </div>
    {panel.type === 'candlestick'
      ? <InteractiveCandlestickChart panel={panel} state={state} onConfigChange={onConfigChange} />
      : panel.type === 'heatmap'
        ? <div className="heatmap-grid">{market.movers.slice(0, 12).map((item) => <div key={item.stock.id} className={`heat-tile ${item.changePercent < 0 ? 'down' : 'up'}`}><b>{item.stock.symbol}</b><span>{item.changePercent >= 0 ? '+' : ''}{item.changePercent.toFixed(2)}%</span></div>)}</div>
        : isPortfolioPanel && !hasPortfolio
          ? <div className="empty-chart-state"><strong>No portfolio data yet</strong><span>Make your first trade to activate this analysis.</span></div>
          : isOptionsPanel && !state.optionsAccount
            ? <div className="empty-chart-state"><strong>Options analytics unavailable</strong><span>Enable options trading to populate volatility analysis.</span></div>
            : values.length < 2
              ? <div className="empty-chart-state"><strong>Market chart is warming up</strong><span>Advance the simulation during market hours to build benchmark history.</span></div>
              : <div className="chart-placeholder"><div className="chart-y-labels"><span>{max.toFixed(1)}</span><span>{market.value.toFixed(1)}</span><span>{min.toFixed(1)}</span></div><svg viewBox="0 0 300 90" preserveAspectRatio="none" role="img" aria-label={`${panel.title} based on Livermore 30 benchmark history`}><path d="M0 20 H300 M0 45 H300 M0 70 H300" className="chart-gridline"/><polyline points={points} className="chart-line"/></svg><div className="chart-x-labels"><span>Open</span><span>Session</span><span>Close</span></div></div>}
    <div className="panel-footer"><span>ⓘ {isPortfolioPanel ? (hasPortfolio ? 'Portfolio holdings detected' : 'Awaiting first trade') : isOptionsPanel ? 'Options account required' : panel.type === 'candlestick' ? 'Scroll to zoom · drag to pan · crosshair for OHLC' : 'Livermore 30 benchmark history'}</span><button onClick={onExpand}>Open analysis ↗</button></div>
  </section>
}
