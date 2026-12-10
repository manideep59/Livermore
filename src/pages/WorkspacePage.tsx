import { useMemo, useState } from 'react'
import type { ChartPanelType, WorkspaceId } from '../app/designTokens'
import { useDashboardStore } from '../features/dashboard/dashboardStore'
import { ChartPanel } from '../components/dashboard/ChartPanel'

const chartTypes: { type: ChartPanelType; label: string }[] = [
  { type: 'candlestick', label: 'Candlestick' }, { type: 'heatmap', label: 'Market heatmap' },
  { type: 'options-volatility', label: 'Options volatility' }, { type: 'portfolio-performance', label: 'Portfolio performance' }, { type: 'risk', label: 'Risk analysis' },
]
const pageTitles: Record<WorkspaceId, string> = { overview: 'Market discovery', markets: 'Markets', 'stock-analysis': 'Stock analysis', portfolio: 'Portfolio', options: 'Options', simulator: 'Simulator' }

export function WorkspacePage({ workspace, onExpand }: { workspace: WorkspaceId; onExpand: (title: string) => void }) {
  const mode = useDashboardStore((state) => state.mode)
  const minimalPanels = useDashboardStore((state) => state.minimalPanels)
  const detailedPanels = useDashboardStore((state) => state.detailedPanels)
  const workspaces = useDashboardStore((state) => state.workspaces)
  const addChartPanel = useDashboardStore((state) => state.addChartPanel)
  const removeChartPanel = useDashboardStore((state) => state.removeChartPanel)
  const togglePanel = useDashboardStore((state) => state.togglePanel)
  const [showAdd, setShowAdd] = useState(false)
  const [showPanelSettings, setShowPanelSettings] = useState(false)
  const panels = useMemo(() => workspaces[0]?.panels.filter((panel) => panel.visible && (mode === 'minimal' ? minimalPanels : detailedPanels).includes(panel.id)) ?? [], [workspaces, mode, minimalPanels, detailedPanels])

  if (workspace === 'portfolio') return <main className="page-content"><div className="page-intro"><div><p className="eyebrow">YOUR INVESTMENT JOURNEY</p><h1>Portfolio</h1><p className="muted">Your holdings and performance will appear here after your first trade.</p></div></div><section className="empty-state panel"><div className="empty-icon">▤</div><h2>Your portfolio is waiting</h2><p>You haven't made any trades yet. Explore the simulated market, build a watchlist and make your first investment when you're ready.</p><button className="primary-button" onClick={() => window.dispatchEvent(new CustomEvent('livermore:navigate', { detail: 'markets' }))}>Explore markets</button></section></main>

  return <main className="page-content">
    <div className="page-intro"><div><p className="eyebrow">{workspace === 'overview' ? 'WELCOME TO LIVERMORE' : 'MARKET WORKSPACE'}</p><h1>{pageTitles[workspace]}</h1><p className="muted">{workspace === 'overview' ? 'Explore the simulated market, discover companies and start building your portfolio.' : 'Analyse market activity and explore the instruments that interest you.'}</p></div><div className="session-pill"><span className="status-dot"/> SIMULATED SESSION</div></div>
    <section className="market-hero panel"><div className="market-hero-copy"><p className="eyebrow">LIVERMORE 30 · MARKET BENCHMARK</p><div className="benchmark-value">Market overview</div><p className="muted">Your simulated market benchmark will appear here when the market data feed is connected.</p><div className="benchmark-meta"><span className="neutral-pill">Awaiting market data</span><span className="muted small">30 constituent concept</span></div></div><div className="benchmark-visual"><div className="benchmark-bars">{Array.from({ length: 30 }, (_, i) => <span key={i} style={{ height: `${18 + ((i * 17) % 65)}%` }} />)}</div></div></section>
    <div className="stat-grid"><div className="stat-card panel"><span>Portfolio value</span><strong>—</strong><small>Make your first trade to begin</small></div><div className="stat-card panel"><span>Market breadth</span><strong>—</strong><small>Waiting for market data</small></div><div className="stat-card panel"><span>Top mover</span><strong>—</strong><small>Companies ranked by movement</small></div><div className="stat-card panel"><span>Watchlist</span><strong>0 stocks</strong><small>Add companies to follow</small></div></div>
    <div className="section-heading"><div><h2>{mode === 'minimal' ? 'Market snapshot' : 'Market analytics workspace'}</h2><p className="muted">{mode === 'minimal' ? 'A focused view of the market.' : 'Choose, arrange and expand analytical panels.'}</p></div><div className="workspace-actions"><button className="secondary-button" onClick={() => setShowPanelSettings((value) => !value)}>⚙ Panels</button><button className="primary-button" onClick={() => setShowAdd((value) => !value)}>＋ Add chart</button></div></div>
    {showPanelSettings && <section className="panel panel-settings"><div className="panel-heading"><h3>Visible panels</h3><button onClick={() => setShowPanelSettings(false)}>×</button></div><div className="panel-toggle-list">{workspaces[0]?.panels.map((panel) => <label key={panel.id}><input type="checkbox" checked={(mode === 'minimal' ? minimalPanels : detailedPanels).includes(panel.id)} onChange={() => togglePanel(panel.id)}/>{panel.title}</label>)}</div></section>}
    {showAdd && <section className="panel add-panel"><div className="panel-heading"><h3>Add an analytical panel</h3><button onClick={() => setShowAdd(false)}>×</button></div><div className="add-panel-options">{chartTypes.map((chart) => <button key={chart.type} onClick={() => { addChartPanel(chart.type); setShowAdd(false) }}>{chart.label}<span>＋</span></button>)}</div></section>}
    {workspace === 'overview' && <div className="discovery-grid"><section className="panel movers-panel"><div className="panel-heading"><div><h3>Discover companies</h3><p>Market lists will populate from the simulation engine.</p></div><button onClick={() => window.dispatchEvent(new CustomEvent('livermore:navigate', { detail: 'markets' }))}>View market →</button></div><div className="discovery-row"><div><b>Top gainers</b><small>Strongest positive price movement</small></div><span className="muted">No data yet</span></div><div className="discovery-row"><div><b>Top decliners</b><small>Largest negative price movement</small></div><span className="muted">No data yet</span></div><div className="discovery-row"><div><b>Most active</b><small>Highest simulated trading activity</small></div><span className="muted">No data yet</span></div></section><section className="panel onboarding-panel"><div className="onboarding-icon">⌖</div><h3>Start exploring</h3><p>Follow companies, compare sectors and study price behaviour before placing your first order.</p><button className="secondary-button" onClick={() => window.dispatchEvent(new CustomEvent('livermore:navigate', { detail: 'markets' }))}>Browse markets</button></section></div>}
    {panels.length > 0 ? <div className="chart-grid">{panels.map((panel) => <ChartPanel key={panel.id} panel={panel} onExpand={() => onExpand(panel.title)} onRemove={() => removeChartPanel(panel.id)} />)}</div> : <div className="empty-panel-state panel"><p>No panels selected for this dashboard mode.</p><button className="secondary-button" onClick={() => setShowPanelSettings(true)}>Choose panels</button></div>}
  </main>
}
