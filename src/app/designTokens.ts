export const designTokens = {
  colors: {
    black: '#000000', midnight: '#0B132B', navy: '#1C2541', steel: '#3A506B', teal: '#5BC0BE',
    positive: '#35D07F', negative: '#FF647C', warning: '#F6BD60', text: '#E8EEF5', muted: '#A8B3C7',
  },
  radius: { panel: '14px', control: '9px' },
  motion: { fast: '140ms', normal: '200ms' },
} as const

export type DashboardMode = 'minimal' | 'detailed'
export type WorkspaceId = 'overview' | 'markets' | 'portfolio' | 'stock-analysis' | 'options' | 'simulator' | 'economy'
export type ChartPanelType = 'candlestick' | 'heatmap' | 'options-volatility' | 'portfolio-performance' | 'risk'
