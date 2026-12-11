import type { WorkspaceId } from '../../app/designTokens'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import { INVESTOR_PROFILES } from '../../engine/trading/wallet'

const items: { id: WorkspaceId; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: '◫' }, { id: 'markets', label: 'Markets', icon: '⌁' },
  { id: 'stock-analysis', label: 'Stock analysis', icon: '⌗' }, { id: 'portfolio', label: 'Portfolio', icon: '▤' },
  { id: 'options', label: 'Options', icon: '◇' }, { id: 'simulator', label: 'Simulator', icon: '◷' },
  { id: 'economy', label: 'Economy', icon: '⌂' },
]

export function Sidebar({ active, onNavigate }: { active: WorkspaceId; onNavigate: (id: WorkspaceId) => void }) {
  const profile = useSimulationStore((state) => state.activeProfile)
  return <aside className="sidebar">
    <div className="brand"><span className="brand-mark">L</span><span>LIVERMORE<small>MARKET SIMULATOR</small></span></div>
    <div className="nav-caption">WORKSPACE</div>
    <nav>{items.map((item) => <button key={item.id} className={`nav-item ${active === item.id ? 'active' : ''}`} onClick={() => onNavigate(item.id)}><span className="nav-icon">{item.icon}</span>{item.label}</button>)}</nav>
    <div className="sidebar-bottom"><div className="market-status"><span className="status-dot"/> SIMULATED MARKET · 60 COMPANIES</div><button className="profile-chip" onClick={() => window.dispatchEvent(new CustomEvent('livermore:manage-profiles'))} title="Manage game profiles">
      <span className="avatar">{profile?.name.slice(0, 1).toUpperCase() ?? 'L'}</span>
      <span>{profile?.name ?? 'Game profile'}<small>{profile ? `${INVESTOR_PROFILES[profile.investorLevel].label} · Practice` : 'Select profile'}</small></span>
      <span className="chevron">⌄</span>
    </button></div>
  </aside>
}
