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
  configureAdvancedTrading,
  addControllerStrategy,
  setControllerStrategyEnabled,
  addControllerConditionalEntry,
  addControllerScheduledExit,
  cancelControllerConditionalEntry,
  cancelControllerScheduledExit,
  updateControllerStrategy,
  recoverControllerOptionStrategyPlan,
  addControllerOptionStrategyPlan,
  submitControllerOptionStrategyPlan,
} from '../../engine/controller'
import { createInitialGameState } from '../../engine/state'
import { createWallet } from '../../engine/trading/wallet'
import { createPortfolio } from '../../engine/trading/portfolio'
import { createTradingAccount } from '../../engine/trading/execution'
import { profileStore } from '../../persistence/profileStore'
import type { GameProfileRecord } from '../../persistence/database'
import { updateEconomicSettings } from '../../engine/economy/engine'
import type { EconomicSettings } from '../../engine/economy/types'
import { createStopLossRule, createTakeProfitRule } from '../../engine/trading/automation'
import type { ExecutionRequest } from '../../engine/trading/execution'
import type { OptionContract } from '../../engine/options/contracts'
import type { OptionTradeAction } from '../../engine/trading/optionsTrading'
import type { StrategyDefinition } from '../../engine/trading/strategy'
import type { ConditionalEntryRule, ScheduledExitRule } from '../../engine/trading/advancedAutomation'
import type { OptionStrategyPlan } from '../../engine/trading/optionsStrategyAutomation'
import type { RiskControlConfig } from '../../engine/trading/riskControls'
import type { TransactionChargeConfig } from '../../engine/trading/charges'

interface SimulationState {
  controller: SimulationControllerState | null
  initialized: boolean
  activeProfile: GameProfileRecord | null
  loadProfile: (profile: GameProfileRecord) => Promise<void>
  clearActiveProfile: () => void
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
  addStrategy: (strategy: StrategyDefinition) => void
  setStrategyEnabled: (strategyId: string, enabled: boolean) => void
  updateStrategy: (strategy: StrategyDefinition) => void
  cancelConditionalEntry: (ruleId: string) => void
  cancelScheduledExit: (ruleId: string) => void
  recoverOptionStrategyPlan: (planId: string, action: 'cancel' | 'unwind') => void
  addConditionalEntry: (rule: ConditionalEntryRule) => void
  addScheduledExit: (rule: ScheduledExitRule) => void
  addOptionStrategyPlan: (plan: OptionStrategyPlan) => void
  submitOptionStrategyPlan: (plan: OptionStrategyPlan) => void
  configureRiskControls: (config: RiskControlConfig) => void
  configureTransactionCharges: (config: TransactionChargeConfig) => void
}

export const useSimulationStore = create<SimulationState>((set, get) => ({
  controller: null,
  initialized: false,
  activeProfile: null,
  loadProfile: async (profile) => {
    const restored = await profileStore.loadController(profile.ownerId, profile.id)
    const controller = restored ?? enableControllerOptions(createSimulationController(
      createInitialGameState(profile.seed, { stockCount: 60 }),
      undefined,
      createTradingAccount(createWallet(profile.investorLevel), createPortfolio()),
    ))
    set({ controller, activeProfile: profile, initialized: true })
    if (!restored) await profileStore.saveController(profile.ownerId, profile.id, controller)
  },
  clearActiveProfile: () => set({ controller: null, activeProfile: null, initialized: false }),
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
  addStrategy: (strategy) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: addControllerStrategy(current, strategy) })
  },
  setStrategyEnabled: (strategyId, enabled) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: setControllerStrategyEnabled(current, strategyId, enabled) })
  },
  updateStrategy: (strategy) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: updateControllerStrategy(current, strategy) })
  },
  cancelConditionalEntry: (ruleId) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: cancelControllerConditionalEntry(current, ruleId) })
  },
  cancelScheduledExit: (ruleId) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: cancelControllerScheduledExit(current, ruleId) })
  },
  recoverOptionStrategyPlan: (planId, action) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: recoverControllerOptionStrategyPlan(current, planId, action) })
  },
  addConditionalEntry: (rule) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: addControllerConditionalEntry(current, rule) })
  },
  addScheduledExit: (rule) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: addControllerScheduledExit(current, rule) })
  },
  addOptionStrategyPlan: (plan) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: addControllerOptionStrategyPlan(current, plan) })
  },
  submitOptionStrategyPlan: (plan) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: submitControllerOptionStrategyPlan(current, plan) })
  },
  configureRiskControls: (config) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: configureAdvancedTrading(current, { riskConfig: config }) })
  },
  configureTransactionCharges: (config) => {
    const current = get().controller
    if (!current) throw new Error('Simulation is not initialised')
    set({ controller: configureAdvancedTrading(current, { chargeConfig: config }) })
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
