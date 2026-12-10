import { useDashboardStore } from '../../features/dashboard/dashboardStore'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import { formatIST, marketPhase } from '../../engine/clock'
import type { SimulationSpeed } from '../../engine/controller'

export function TopBar() {
  const mode = useDashboardStore((state) => state.mode)
  const setMode = useDashboardStore((state) => state.setMode)
  const controller = useSimulationStore((state) => state.controller)
  const play = useSimulationStore((state) => state.play)
  const pause = useSimulationStore((state) => state.pause)
  const setSpeed = useSimulationStore((state) => state.setSpeed)
  const phase = controller ? marketPhase(controller.game.tick, controller.game.calendarSeed) : 'closed'
  return <header className="topbar">
    <div className="breadcrumbs">Livermore <span>/</span> <strong>{mode === 'minimal' ? 'Market discovery' : 'Detailed market overview'}</strong></div>
    <div className="topbar-actions">
      {controller && <div className="simulation-controls">
        <span className="muted small">{formatIST(controller.game.tick)}</span>
        <span className="session-pill"><span className={phase === 'open' ? 'status-dot' : 'status-dot inactive'}/>{phase.toUpperCase()}</span>
        <button className="secondary-button" onClick={controller.isPlaying ? pause : play}>{controller.isPlaying ? 'Pause' : 'Play'}</button>
        <select aria-label="Simulation speed" value={controller.speed} onChange={(event) => setSpeed(Number(event.target.value) as SimulationSpeed)}>
          {[1, 5, 20, 100].map((speed) => <option key={speed} value={speed}>{speed}x</option>)}
        </select>
      </div>}
      <button className="search-button" onClick={() => window.dispatchEvent(new Event('livermore:command-palette'))}>⌕ <span>Search markets, stocks...</span><kbd>Ctrl K</kbd></button>
      <div className="mode-switch" aria-label="Dashboard mode"><button className={mode === 'minimal' ? 'selected' : ''} onClick={() => setMode('minimal')}>Minimal</button><button className={mode === 'detailed' ? 'selected' : ''} onClick={() => setMode('detailed')}>Detailed</button></div>
      <button className="icon-button" title="Notifications">♧</button>
    </div>
  </header>
}
