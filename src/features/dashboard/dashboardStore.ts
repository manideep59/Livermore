import { create } from 'zustand'
import type { ChartPanelType, DashboardMode, WorkspaceId } from '../../app/designTokens'

export interface ChartPanelConfig {
  id: string
  type: ChartPanelType
  title: string
  source: 'market-index' | 'watchlist' | 'portfolio' | 'selected-stock'
  visible: boolean
}

export interface WorkspaceLayout {
  id: string
  name: string
  panels: ChartPanelConfig[]
}

interface DashboardState {
  mode: DashboardMode
  activeWorkspace: WorkspaceId
  minimalPanels: string[]
  detailedPanels: string[]
  workspaces: WorkspaceLayout[]
  setMode: (mode: DashboardMode) => void
  setActiveWorkspace: (workspace: WorkspaceId) => void
  togglePanel: (panelId: string) => void
  addChartPanel: (type: ChartPanelType) => void
  removeChartPanel: (id: string) => void
}

const defaultPanels: ChartPanelConfig[] = [
  { id: 'market-main', type: 'candlestick', title: 'Market benchmark', source: 'market-index', visible: true },
  { id: 'market-heatmap', type: 'heatmap', title: 'Market heatmap', source: 'market-index', visible: true },
  { id: 'options-vol', type: 'options-volatility', title: 'Options volatility', source: 'selected-stock', visible: true },
  { id: 'portfolio-performance', type: 'portfolio-performance', title: 'Portfolio performance', source: 'portfolio', visible: true },
  { id: 'portfolio-risk', type: 'risk', title: 'Risk overview', source: 'portfolio', visible: true },
]

const STORAGE_KEY = 'livermore.dashboard.preferences.v1'
function readPreferences(): Partial<Pick<DashboardState, 'mode' | 'activeWorkspace' | 'minimalPanels' | 'detailedPanels'>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) as ReturnType<typeof readPreferences> : {}
  } catch { return {} }
}

export const useDashboardStore = create<DashboardState>((set, get) => ({
  mode: readPreferences().mode ?? 'minimal',
  activeWorkspace: readPreferences().activeWorkspace ?? 'overview',
  minimalPanels: readPreferences().minimalPanels ?? ['market-main', 'market-movers', 'market-breadth'],
  detailedPanels: readPreferences().detailedPanels ?? defaultPanels.map((panel) => panel.id),
  workspaces: [{ id: 'default-analysis', name: 'Market Analysis', panels: defaultPanels }],
  setMode: (mode) => { set({ mode }); persistPreferences(get()) },
  setActiveWorkspace: (activeWorkspace) => { set({ activeWorkspace }); persistPreferences(get()) },
  togglePanel: (panelId) => {
    const key = get().mode === 'minimal' ? 'minimalPanels' : 'detailedPanels'
    const current = get()[key]
    set({ [key]: current.includes(panelId) ? current.filter((id) => id !== panelId) : [...current, panelId] })
    persistPreferences(get())
  },
  addChartPanel: (type) => {
    const id = `${type}-${Date.now()}`
    const title = ({ candlestick: 'Candlestick chart', heatmap: 'Market heatmap', 'options-volatility': 'Options volatility', 'portfolio-performance': 'Portfolio performance', risk: 'Risk analysis' } satisfies Record<ChartPanelType, string>)[type]
    set((state) => ({ workspaces: state.workspaces.map((workspace, index) => index === 0 ? { ...workspace, panels: [...workspace.panels, { id, type, title, source: type === 'portfolio-performance' || type === 'risk' ? 'portfolio' : 'market-index', visible: true }] } : workspace) }))
  },
  removeChartPanel: (id) => set((state) => ({ workspaces: state.workspaces.map((workspace) => ({ ...workspace, panels: workspace.panels.filter((panel) => panel.id !== id) })) })),
}))

function persistPreferences(state: DashboardState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: state.mode, activeWorkspace: state.activeWorkspace, minimalPanels: state.minimalPanels, detailedPanels: state.detailedPanels }))
  } catch { /* Preferences remain usable for the current session if storage is unavailable. */ }
}
