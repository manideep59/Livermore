import type { ChartPanelConfig } from '../../features/dashboard/dashboardStore'

const series = {
  candlestick: [68, 61, 64, 48, 53, 39, 43, 31, 36, 22, 27, 15, 19],
  heatmap: [32, 48, 24, 65, 43, 77, 55, 34, 61, 46, 73, 39],
  'options-volatility': [62, 54, 47, 40, 34, 31, 36, 44, 55, 67, 78],
  'portfolio-performance': [75, 70, 73, 61, 64, 50, 54, 42, 47, 32, 36, 24],
  risk: [24, 28, 31, 29, 39, 44, 41, 52, 48, 57, 61],
} satisfies Record<ChartPanelConfig['type'], number[]>

export function ChartPanel({ panel, onExpand, onRemove }: { panel: ChartPanelConfig; onExpand: () => void; onRemove: () => void }) {
  const points = series[panel.type].map((value, index) => `${index * 25},${value}`).join(' ')
  return <section className="panel chart-panel">
    <div className="panel-heading"><div><h3>{panel.title}</h3><p>{panel.source === 'portfolio' ? 'Available after your first trades' : 'Illustrative preview · simulated data source'}</p></div><div className="panel-tools"><button title="Expand chart" onClick={onExpand}>⛶</button><button title="Remove panel" onClick={onRemove}>×</button></div></div>
    {panel.type === 'heatmap' ? <div className="heatmap-grid">{series.heatmap.map((value, index) => <div key={index} className={`heat-tile ${index % 3 === 0 ? 'down' : 'up'}`}><b>{['TECH','BANK','AUTO','ENERGY','HEALTH','FMCG','IT','MEDIA','METAL','REALTY','PHARMA','POWER'][index]}</b><span>{index % 3 === 0 ? '−' : '+'}{(value / 10).toFixed(1)}%</span></div>)}</div> : <div className="chart-placeholder"><div className="chart-y-labels"><span>High</span><span>Mid</span><span>Low</span></div><svg viewBox="0 0 300 90" preserveAspectRatio="none" role="img" aria-label={`${panel.title} illustrative chart`}><path d="M0 20 H300 M0 45 H300 M0 70 H300" className="chart-gridline"/><polyline points={points} className={`chart-line ${panel.type === 'risk' ? 'risk-line' : ''}`} /></svg><div className="chart-x-labels"><span>09:15</span><span>11:00</span><span>13:00</span><span>15:30</span></div></div>}
    <div className="panel-footer"><span>ⓘ {panel.type === 'portfolio-performance' || panel.type === 'risk' ? 'Connect portfolio data to activate' : 'Select an instrument to analyse'}</span><button onClick={onExpand}>Open analysis ↗</button></div>
  </section>
}
