import { useEffect, useState } from 'react'
import type { WorkspaceId } from './app/designTokens'
import { Sidebar } from './components/layout/Sidebar'
import { TopBar } from './components/layout/TopBar'
import { WorkspacePage } from './pages/WorkspacePage'
import { useDashboardStore } from './features/dashboard/dashboardStore'
import { useSimulationStore } from './features/simulation/simulationStore'

export default function App() {
  const activeWorkspace = useDashboardStore((state) => state.activeWorkspace)
  const setActiveWorkspace = useDashboardStore((state) => state.setActiveWorkspace)
  const initialize = useSimulationStore((state) => state.initialize)
  const controller = useSimulationStore((state) => state.controller)
  const advance = useSimulationStore((state) => state.advance)
  const [expandedChart, setExpandedChart] = useState<string | null>(null)
  const [commandOpen, setCommandOpen] = useState(false)

  useEffect(() => { initialize() }, [initialize])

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
    {expandedChart && <div className="modal-backdrop" role="presentation" onClick={() => setExpandedChart(null)}><div className="expanded-modal panel" role="dialog" aria-modal="true" aria-label={expandedChart} onClick={(event) => event.stopPropagation()}><div className="panel-heading"><h2>{expandedChart}</h2><button onClick={() => setExpandedChart(null)}>×</button></div><div className="expanded-content"><p>Expanded analytical workspace</p><p className="muted">The full-screen chart viewer will connect to live simulation series in the chart integration milestone.</p></div></div></div>}
    {commandOpen && <div className="modal-backdrop" role="presentation" onClick={() => setCommandOpen(false)}><div className="command-modal panel" role="dialog" aria-modal="true" aria-label="Command palette" onClick={(event) => event.stopPropagation()}><input autoFocus placeholder="Search workspaces..." onKeyDown={(event) => { const match: Record<string, WorkspaceId> = { overview: 'overview', markets: 'markets', portfolio: 'portfolio', options: 'options', simulator: 'simulator', stocks: 'stock-analysis' }; const key = event.currentTarget.value.toLowerCase(); if (event.key === 'Enter' && match[key]) { setActiveWorkspace(match[key]); setCommandOpen(false) } }}/><p className="muted">Try: overview, markets, stocks, portfolio, options or simulator</p><button className="secondary-button" onClick={() => setCommandOpen(false)}>Close</button></div></div>}
  </div>
}
