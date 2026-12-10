import { create } from 'zustand'
import {
  advanceControllerByMinutes,
  createSimulationController,
  enableControllerOptions,
  placeControllerOrder,
  cancelControllerOrder,
  addControllerOcoPair,
  placeControllerOptionOrder,
  cancelControllerOptionOrder,
  modifyControllerOptionOrder,
  placeControllerOptionTrade,
  type ControllerOptionTradeRequest,
  type ControllerOptionOrderSide,
  type SimulationControllerState,
  type SimulationSpeed,
} from '../../engine/controller'
import { createInitialGameState } from '../../engine/state'
import { updateEconomicSettings } from '../../engine/economy/engine'
import type { EconomicSettings } from '../../engine/economy/types'
import { createStopLossRule, createTakeProfitRule } from '../../engine/trading/automation'
import type { ExecutionRequest } from '../../engine/trading/execution'
import type { OptionContract } from '../../engine/options/contracts'
import type { OptionTradeAction } from '../../engine/trading/optionsTrading'

interface SimulationState {
  controller: SimulationControllerState | null
  initialized: boolean
  initialize: (seed?: string | number) => void
  advance: (minutes?: number) => void
  play: () => void
  pause: () => void
  setSpeed: (speed: SimulationSpeed) => void
  updateEconomicSettings: (patch: Partial<EconomicSettings>) => void
  markEconomicNewsRead: (articleId: string) => void
  placeOrder: (request: ExecutionRequest) => string
  cancelOrder: (orderId: string) => void
  addOcoProtection: (input: { stockId: number; quantity: number; stopLossPaise: number; targetPaise: number }) => void
  placeOptionLimitOrder: (input: { side: ControllerOptionOrderSide; contract: OptionContract; lots: number; limitPricePaise: number; positionId?: string }) => string
  cancelOptionOrder: (orderId: string) => void
  modifyOptionOrder: (orderId: string, changes: { lots?: number; limitPricePaise?: number }) => void
  executeOptionMarketTrade: (input: Omit<ControllerOptionTradeRequest, 'tradeId'> & { action: OptionTradeAction }) => string
}

export const useSimulationStore = create<SimulationState>((set, get) => ({
  controller: null,
  initialized: false,
  initialize: (seed = 'livermore-demo-v1') => {
    if (get().initialized) return
    const game = createInitialGameState(seed, { stockCount: 60 })
    const controller = enableControllerOptions(createSimulationController(game))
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
  updateEconomicSettings: (patch) => set((state) => {
    const current = state.controller
    if (!current?.game.economic) return {}
    return { controller: { ...current, game: { ...current.game, economic: updateEconomicSettings(current.game.economic, patch) } } }
  }),
  markEconomicNewsRead: (articleId) => set((state) => {
    const current = state.controller
    if (!current?.game.economic) return {}
    const economic = { ...current.game.economic, news: current.game.economic.news.map((article) => article.id === articleId ? { ...article, read: true } : article) }
    return { controller: { ...current, game: { ...current.game, economic } } }
  }),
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
  placeOptionLimitOrder: (input) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    const orderId = `OPT-LMT-${current.game.tick}-${(current.optionOrders?.length ?? 0) + 1}`
    set({ controller: placeControllerOptionOrder(current, { ...input, orderId }) })
    return orderId
  },
  cancelOptionOrder: (orderId) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: cancelControllerOptionOrder(current, orderId) })
  },
  modifyOptionOrder: (orderId, changes) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: modifyControllerOptionOrder(current, orderId, changes) })
  },
  executeOptionMarketTrade: (input) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    const tradeId = `OPT-MKT-${current.game.tick}-${(current.optionsAccount?.optionTradeLedger.length ?? 0) + 1}`
    const request: ControllerOptionTradeRequest = { ...input, tradeId }
    set({ controller: placeControllerOptionTrade(current, request) })
    return tradeId
  },
}))

export function selectController(state: SimulationState): SimulationControllerState | null {
  return state.controller
}
