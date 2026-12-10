import { create } from 'zustand'
import {
  advanceControllerByMinutes,
  createSimulationController,
  type SimulationControllerState,
  type SimulationSpeed,
} from '../../engine/controller'
import { createInitialGameState } from '../../engine/state'

interface SimulationState {
  controller: SimulationControllerState | null
  initialized: boolean
  initialize: (seed?: string | number) => void
  advance: (minutes?: number) => void
  play: () => void
  pause: () => void
  setSpeed: (speed: SimulationSpeed) => void
}

export const useSimulationStore = create<SimulationState>((set, get) => ({
  controller: null,
  initialized: false,
  initialize: (seed = 'livermore-demo-v1') => {
    if (get().initialized) return
    const game = createInitialGameState(seed, { stockCount: 30 })
    const controller = createSimulationController(game)
    set({ controller, initialized: true })
  },
  advance: (minutes = 1) => {
    const current = get().controller
    if (!current || minutes <= 0) return
    set({ controller: advanceControllerByMinutes(current, minutes) })
  },
  play: () => set((state) => state.controller
    ? { controller: { ...state.controller, isPlaying: true } }
    : {}),
  pause: () => set((state) => state.controller
    ? { controller: { ...state.controller, isPlaying: false } }
    : {}),
  setSpeed: (speed) => set((state) => state.controller
    ? { controller: { ...state.controller, speed } }
    : {}),
}))

export function selectController(state: SimulationState): SimulationControllerState | null {
  return state.controller
}
