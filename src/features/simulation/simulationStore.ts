import { create } from 'zustand'
import {
  advanceControllerByMinutes,
  createSimulationController,
  type SimulationControllerState,
  type SimulationSpeed,
} from '../../engine/controller'
import { createInitialGameState } from '../../engine/state'
import {
  placeControllerOrder,
  cancelControllerOrder,
  addControllerOcoPair,
} from '../../engine/controller'
import { createStopLossRule, createTakeProfitRule } from '../../engine/trading/automation'
import type { ExecutionRequest } from '../../engine/trading/execution' 

interface SimulationState {
  controller: SimulationControllerState | null
  initialized: boolean
  initialize: (seed?: string | number) => void
  advance: (minutes?: number) => void
  play: () => void
  pause: () => void
  setSpeed: (speed: SimulationSpeed) => void
  placeOrder: (request: ExecutionRequest) => string
  cancelOrder: (orderId: string) => void
  addOcoProtection: (input: { stockId: number; quantity: number; stopLossPaise: number; targetPaise: number }) => void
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
  placeOrder: (request) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    const orderId = `STK-${current.game.tick}-${current.tradingAccount.orders.length + 1}`
    set({ controller: placeControllerOrder(current, request, orderId) })
    return orderId
  },
  cancelOrder: (orderId) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: cancelControllerOrder(current, orderId) })
  },
  addOcoProtection: ({ stockId, quantity, stopLossPaise, targetPaise }) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    const groupId = `OCO-${current.game.tick}-${current.tradingAccount.automationRules.length + 1}`
    const stop = createStopLossRule(`${groupId}-SL`, stockId, quantity, stopLossPaise, current.game.tick)
    const target = createTakeProfitRule(`${groupId}-TP`, stockId, quantity, targetPaise, current.game.tick)
    set({ controller: addControllerOcoPair(current, stop, target, groupId) })
  },
}))

export function selectController(state: SimulationState): SimulationControllerState | null {
  return state.controller
}
