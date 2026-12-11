import { useEffect, useState } from 'react'
import type { WorkspaceId } from './app/designTokens'
import { Sidebar } from './components/layout/Sidebar'
import { TopBar } from './components/layout/TopBar'
import { WorkspacePage } from './pages/WorkspacePage'
import { useSimulationStore } from './features/simulation/simulationStore'
import { useDashboardStore, type ChartPanelConfig } from './features/dashboard/dashboardStore'
import { ChartPanel } from './components/dashboard/ChartPanel'
import { AccountGate } from './components/account/AccountGate'

export default function App() {
  return <AccountGate><LivermoreWorkspace /></AccountGate>
}

function LivermoreWorkspace() {
  const activeWorkspace = useDashboardStore((state) => state.activeWorkspace)
  const setActiveWorkspace = useDashboardStore((state) => state.setActiveWorkspace)
  const controller = useSimulationStore((state) => state.controller)
  const controllerState = controller
  const advance = useSimulationStore((state) => state.advance)
  const [expandedChart, setExpandedChart] = useState<ChartPanelConfig | null>(null)
  const updateChartPanel = useDashboardStore((state) => state.updateChartPanel)
  const [commandOpen, setCommandOpen] = useState(false)

  useEffect(() => {
    if (!controller?.isPlaying) return
    const timer = window.setInterval(() => advance(controller.speed), 1000)
    return () => window.clearInterval(timer)
  }, [controller?.isPlaying, controller?.speed, advance])

  useEffect(() => {
    const navigate = (event: Event) => {
      const target = (event as CustomEvent<WorkspaceId>).detail
      if (target) setActiveWorkspace(target)
    }
    const command = () => setCommandOpen(true)
    const keyboard = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommandOpen(true) } }
    window.addEventListener('livermore:navigate', navigate)
    window.addEventListener('livermore:command-palette', command)
    window.addEventListener('keydown', keyboard)
    return () => { window.removeEventListener('livermore:navigate', navigate); window.removeEventListener('livermore:command-palette', command); window.removeEventListener('keydown', keyboard) }
  }, [setActiveWorkspace])

  return <div className="app-shell"><Sidebar active={activeWorkspace} onNavigate={setActiveWorkspace}/><div className="app-main"><TopBar/><WorkspacePage workspace={activeWorkspace} onExpand={setExpandedChart}/></div>
    {expandedChart && controllerState && <div className="modal-backdrop chart-fullscreen-backdrop" role="presentation" onClick={() => setExpandedChart(null)}><div className="expanded-modal panel" role="dialog" aria-modal="true" aria-label={expandedChart.title} onClick={(event) => event.stopPropagation()}><div className="panel-heading"><div><h2>{expandedChart.title}</h2><p className="muted">Expanded analytical view</p></div><button onClick={() => setExpandedChart(null)}>×</button></div><ChartPanel panel={expandedChart} state={controllerState} onExpand={() => undefined} onRemove={() => setExpandedChart(null)} onConfigChange={(patch) => { updateChartPanel(expandedChart.id, patch); setExpandedChart((current) => current ? { ...current, ...patch } : current) }} /></div></div>}
    {commandOpen && <div className="modal-backdrop" role="presentation" onClick={() => setCommandOpen(false)}><div className="command-modal panel" role="dialog" aria-modal="true" aria-label="Command palette" onClick={(event) => event.stopPropagation()}><input autoFocus placeholder="Search workspaces..." onKeyDown={(event) => { const match: Record<string, WorkspaceId> = { overview: 'overview', markets: 'markets', portfolio: 'portfolio', options: 'options', simulator: 'simulator', economy: 'economy', stocks: 'stock-analysis' }; const key = event.currentTarget.value.toLowerCase(); if (event.key === 'Enter' && match[key]) { setActiveWorkspace(match[key]); setCommandOpen(false) } }}/><p className="muted">Try: overview, markets, stocks, portfolio, options, simulator or economy</p><button className="secondary-button" onClick={() => setCommandOpen(false)}>Close</button></div></div>}
  </div>
}
