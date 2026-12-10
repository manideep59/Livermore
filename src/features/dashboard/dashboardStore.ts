import { create } from 'zustand'
import type { CandleInterval } from '../../engine/market/candles'
import type { ChartIndicator } from './chartAnalytics'
import type { ChartPanelType, DashboardMode, WorkspaceId } from '../../app/designTokens'

export interface ChartPanelConfig {
  id: string
  type: ChartPanelType
  title: string
  source: 'market-index' | 'watchlist' | 'portfolio' | 'selected-stock'
  visible: boolean
  stockId?: number
  timeframe?: CandleInterval
  indicators?: ChartIndicator[]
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
  updateChartPanel: (id: string, patch: Partial<Pick<ChartPanelConfig, 'stockId' | 'timeframe' | 'indicators'>>) => void
  removeChartPanel: (id: string) => void
  reorderChartPanels: (sourceId: string, targetId: string) => void
}

const defaultPanels: ChartPanelConfig[] = [
  { id: 'market-main', type: 'candlestick', title: 'Market chart', source: 'selected-stock', visible: true, timeframe: '1m', indicators: [] },
  { id: 'market-heatmap', type: 'heatmap', title: 'Market heatmap', source: 'market-index', visible: true },
  { id: 'options-vol', type: 'options-volatility', title: 'Options volatility', source: 'selected-stock', visible: true },
  { id: 'portfolio-performance', type: 'portfolio-performance', title: 'Portfolio performance', source: 'portfolio', visible: true },
  { id: 'portfolio-risk', type: 'risk', title: 'Risk overview', source: 'portfolio', visible: true },
]

const STORAGE_KEY = 'livermore.dashboard.preferences.v1'
type StoredPreferences = Partial<Pick<DashboardState, 'mode' | 'activeWorkspace' | 'minimalPanels' | 'detailedPanels' | 'workspaces'>>

function readPreferences(): StoredPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) as StoredPreferences : {}
  } catch { return {} }
}

const stored = readPreferences()
const initialWorkspaces = stored.workspaces?.length ? stored.workspaces : [
  { id: 'default-analysis', name: 'Market Analysis', panels: defaultPanels },
]

export const useDashboardStore = create<DashboardState>((set, get) => ({
  mode: stored.mode ?? 'minimal',
  activeWorkspace: stored.activeWorkspace ?? 'overview',
  minimalPanels: stored.minimalPanels ?? ['market-main'],
  detailedPanels: stored.detailedPanels ?? defaultPanels.map((panel) => panel.id),
  workspaces: initialWorkspaces,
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
    set((state) => ({
      workspaces: state.workspaces.map((workspace, index) => index === 0
        ? { ...workspace, panels: [...workspace.panels, {
          id, type, title,
          source: type === 'portfolio-performance' || type === 'risk' ? 'portfolio' : type === 'candlestick' ? 'selected-stock' : 'market-index',
          visible: true,
          ...(type === 'candlestick' ? { timeframe: '1m' as const, indicators: [] } : {}),
        }] }
        : workspace),
      detailedPanels: [...state.detailedPanels, id],
    }))
    persistPreferences(get())
  },
  updateChartPanel: (id, patch) => {
    set((state) => ({
      workspaces: state.workspaces.map((workspace) => ({
        ...workspace,
        panels: workspace.panels.map((panel) => panel.id === id ? { ...panel, ...patch } : panel),
      })),
    }))
    persistPreferences(get())
  },
  removeChartPanel: (id) => {
    set((state) => ({
      workspaces: state.workspaces.map((workspace) => ({ ...workspace, panels: workspace.panels.filter((panel) => panel.id !== id) })),
      minimalPanels: state.minimalPanels.filter((panelId) => panelId !== id),
      detailedPanels: state.detailedPanels.filter((panelId) => panelId !== id),
    }))
    persistPreferences(get())
  },
  reorderChartPanels: (sourceId, targetId) => {
    if (sourceId === targetId) return
    set((state) => ({
      workspaces: state.workspaces.map((workspace) => {
        const from = workspace.panels.findIndex((panel) => panel.id === sourceId)
        const to = workspace.panels.findIndex((panel) => panel.id === targetId)
        if (from < 0 || to < 0) return workspace
        const panels = [...workspace.panels]
        const [moved] = panels.splice(from, 1)
        panels.splice(to, 0, moved)
        return { ...workspace, panels }
      }),
    }))
    persistPreferences(get())
  },
}))

function persistPreferences(state: DashboardState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      mode: state.mode,
      activeWorkspace: state.activeWorkspace,
      minimalPanels: state.minimalPanels,
      detailedPanels: state.detailedPanels,
      workspaces: state.workspaces,
    }))
  } catch { /* Preferences remain usable for the current session if storage is unavailable. */ }
}
