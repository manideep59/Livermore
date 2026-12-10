import { useDashboardStore } from '../../features/dashboard/dashboardStore'

export function TopBar() {
  const mode = useDashboardStore((state) => state.mode)
  const setMode = useDashboardStore((state) => state.setMode)
  return <header className="topbar">
    <div className="breadcrumbs">Livermore <span>/</span> <strong>{mode === 'minimal' ? 'Market discovery' : 'Detailed market overview'}</strong></div>
    <div className="topbar-actions"><button className="search-button" onClick={() => window.dispatchEvent(new Event('livermore:command-palette'))}>⌕ <span>Search markets, stocks...</span><kbd>Ctrl K</kbd></button><div className="mode-switch" aria-label="Dashboard mode"><button className={mode === 'minimal' ? 'selected' : ''} onClick={() => setMode('minimal')}>Minimal</button><button className={mode === 'detailed' ? 'selected' : ''} onClick={() => setMode('detailed')}>Detailed</button></div><button className="icon-button" title="Notifications">♧</button></div>
  </header>
}
