import { useMemo, useState } from 'react'
import type { ChartPanelType, WorkspaceId } from '../app/designTokens'
import { useDashboardStore, type ChartPanelConfig } from '../features/dashboard/dashboardStore'
import { ChartPanel } from '../components/dashboard/ChartPanel'
import { useSimulationStore } from '../features/simulation/simulationStore'
import { selectLivermore30 } from '../features/dashboard/marketSelectors'
import { MarketAnalyticsPanel } from '../components/dashboard/MarketAnalyticsPanel'
import { PortfolioWorkspace } from '../components/portfolio/PortfolioWorkspace'
import { TradingWorkspace } from '../components/trading/TradingWorkspace'
import { OptionsWorkspace } from '../components/options/OptionsWorkspace'
import { EconomicWorkspace } from '../components/economy/EconomicWorkspace'

const chartTypes: { type: ChartPanelType; label: string }[] = [
  { type: 'candlestick', label: 'Candlestick' }, { type: 'heatmap', label: 'Market heatmap' },
  { type: 'options-volatility', label: 'Options volatility' }, { type: 'portfolio-performance', label: 'Portfolio performance' }, { type: 'risk', label: 'Risk analysis' },
]
const pageTitles: Record<WorkspaceId, string> = { overview: 'Market discovery', markets: 'Markets', 'stock-analysis': 'Stock analysis', portfolio: 'Portfolio', options: 'Options', simulator: 'Simulator', economy: 'Economic simulation' }

export function WorkspacePage({ workspace, onExpand }: { workspace: WorkspaceId; onExpand: (panel: ChartPanelConfig) => void }) {
  const controller = useSimulationStore((state) => state.controller)
  const market = useMemo(() => controller ? selectLivermore30(controller) : null, [controller])
  const mode = useDashboardStore((state) => state.mode)
  const minimalPanels = useDashboardStore((state) => state.minimalPanels)
  const detailedPanels = useDashboardStore((state) => state.detailedPanels)
  const workspaces = useDashboardStore((state) => state.workspaces)
  const addChartPanel = useDashboardStore((state) => state.addChartPanel)
  const removeChartPanel = useDashboardStore((state) => state.removeChartPanel)
  const updateChartPanel = useDashboardStore((state) => state.updateChartPanel)
  const reorderChartPanels = useDashboardStore((state) => state.reorderChartPanels)
  const togglePanel = useDashboardStore((state) => state.togglePanel)
  const [showAdd, setShowAdd] = useState(false)
  const [showPanelSettings, setShowPanelSettings] = useState(false)
  const [draggedPanelId, setDraggedPanelId] = useState<string | null>(null)
  const panels = useMemo(() => workspaces[0]?.panels.filter((panel) => panel.visible && (mode === 'minimal' ? minimalPanels : detailedPanels).includes(panel.id)) ?? [], [workspaces, mode, minimalPanels, detailedPanels])

  if (workspace === 'simulator') return <TradingWorkspace />
  if (workspace === 'options') return <OptionsWorkspace />
  if (workspace === 'economy') return <EconomicWorkspace />

  if (workspace === 'portfolio') return controller ? <PortfolioWorkspace state={controller} onExplore={() => window.dispatchEvent(new CustomEvent('livermore:navigate', { detail: 'markets' }))} /> : <main className="page-content"><p className="muted">Initialising your simulated account…</p></main>

  return <main className="page-content">
    <div className="page-intro"><div><p className="eyebrow">{workspace === 'overview' ? 'WELCOME TO LIVERMORE' : 'MARKET WORKSPACE'}</p><h1>{pageTitles[workspace]}</h1><p className="muted">{workspace === 'overview' ? 'Explore the simulated market, discover companies and start building your portfolio.' : 'Analyse market activity and explore the instruments that interest you.'}</p></div><div className="session-pill"><span className="status-dot"/> SIMULATED SESSION</div></div>
    <section className="market-hero panel"><div className="market-hero-copy"><p className="eyebrow">LIVERMORE 30 · MARKET BENCHMARK</p><div className="benchmark-value">{market ? market.value.toFixed(2) : '—'}</div><p className="muted">Equal-weighted benchmark · primary 30 of 60 companies</p><div className="benchmark-meta"><span className="neutral-pill">{market ? `${market.changePercent >= 0 ? '+' : ''}${market.changePercent.toFixed(2)}%` : 'Loading market'}</span><span className="muted small">Base value 1,000</span></div></div><div className="benchmark-visual"><div className="benchmark-bars">{Array.from({ length: 30 }, (_, i) => <span key={i} style={{ height: `${18 + ((i * 17) % 65)}%` }} />)}</div></div></section>
    <div className="stat-grid"><div className="stat-card panel"><span>Available cash</span><strong>{controller ? `₹${((controller.tradingAccount.wallet.cashBalancePaise - controller.tradingAccount.wallet.reservedCashPaise) / 100).toLocaleString('en-IN')}` : '—'}</strong><small>Available virtual cash</small></div><div className="stat-card panel"><span>Market breadth</span><strong>{market ? `${market.advancers} / ${market.decliners}` : '—'}</strong><small>Advancers / decliners</small></div><div className="stat-card panel"><span>Top mover</span><strong>{market?.topGainers[0]?.stock.symbol ?? '—'}</strong><small>{market ? `+${market.topGainers[0]?.changePercent.toFixed(2)}%` : 'No market data'}</small></div><div className="stat-card panel"><span>Companies</span><strong>{controller?.game.stocks.length ?? 0}</strong><small>60-company universe</small></div></div>
    <div className="section-heading"><div><h2>{mode === 'minimal' ? 'Market snapshot' : 'Market analytics workspace'}</h2><p className="muted">{mode === 'minimal' ? 'A focused view of the market.' : 'Choose, arrange and expand analytical panels.'}</p></div><div className="workspace-actions"><button className="secondary-button" onClick={() => setShowPanelSettings((value) => !value)}>⚙ Panels</button><button className="primary-button" onClick={() => setShowAdd((value) => !value)}>＋ Add chart</button></div></div>
    {showPanelSettings && <section className="panel panel-settings"><div className="panel-heading"><h3>Visible panels</h3><button onClick={() => setShowPanelSettings(false)}>×</button></div><div className="panel-toggle-list">{workspaces[0]?.panels.map((panel) => <label key={panel.id}><input type="checkbox" checked={(mode === 'minimal' ? minimalPanels : detailedPanels).includes(panel.id)} onChange={() => togglePanel(panel.id)}/>{panel.title}</label>)}</div></section>}
    {showAdd && <section className="panel add-panel"><div className="panel-heading"><h3>Add an analytical panel</h3><button onClick={() => setShowAdd(false)}>×</button></div><div className="add-panel-options">{chartTypes.map((chart) => <button key={chart.type} onClick={() => { addChartPanel(chart.type); setShowAdd(false) }}>{chart.label}<span>＋</span></button>)}</div></section>}
    {workspace === 'overview' && <div className="discovery-grid"><section className="panel movers-panel"><div className="panel-heading"><div><h3>Discover companies</h3><p>Market lists will populate from the simulation engine.</p></div><button onClick={() => window.dispatchEvent(new CustomEvent('livermore:navigate', { detail: 'markets' }))}>View market →</button></div><div className="discovery-row"><div><b>Top gainers</b><small>Strongest positive price movement</small></div><span className="muted">{market?.topGainers[0] ? `${market.topGainers[0].stock.symbol} +${market.topGainers[0].changePercent.toFixed(2)}%` : '—'}</span></div><div className="discovery-row"><div><b>Top decliners</b><small>Largest negative price movement</small></div><span className="muted">{market?.topDecliners[0] ? `${market.topDecliners[0].stock.symbol} ${market.topDecliners[0].changePercent.toFixed(2)}%` : '—'}</span></div><div className="discovery-row"><div><b>Most active</b><small>Largest intraday range proxy</small></div><span className="muted">{market?.mostActive[0]?.stock.symbol ?? '—'}</span></div></section><section className="panel onboarding-panel"><div className="onboarding-icon">⌖</div><h3>Start exploring</h3><p>Follow companies, compare sectors and study price behaviour before placing your first order.</p><button className="secondary-button" onClick={() => window.dispatchEvent(new CustomEvent('livermore:navigate', { detail: 'markets' }))}>Browse markets</button></section></div>}
    {controller && (workspace === 'markets' || mode === 'detailed') && <MarketAnalyticsPanel state={controller} />}
    {panels.length > 0 ? <div className="chart-grid">{panels.map((panel) => <ChartPanel key={panel.id} panel={panel} state={controller!} onExpand={() => onExpand(panel)} onRemove={() => removeChartPanel(panel.id)} onConfigChange={(patch) => updateChartPanel(panel.id, patch)} onDragStart={() => setDraggedPanelId(panel.id)} onDrop={() => { if (draggedPanelId) reorderChartPanels(draggedPanelId, panel.id); setDraggedPanelId(null) }} />)}</div> : <div className="empty-panel-state panel"><p>No panels selected for this dashboard mode.</p><button className="secondary-button" onClick={() => setShowPanelSettings(true)}>Choose panels</button></div>}
  </main>
}
