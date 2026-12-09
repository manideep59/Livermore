import type { GameState } from './state'
import { advanceMinutes as advanceGameMinutes } from './step'
import { marketPhase } from './clock'
import { circuitLimits } from './market/circuits'
import {
  createMarketHistory,
  recordMarketSnapshot,
  type MarketHistory,
} from './market/history'
import {
  createTradingAccount,
  placeTradingOrder,
  cancelTradingOrder,
  processTradingOrders,
  addTradingAutomationRule,
  addTradingOcoPair,
  cancelTradingAutomationRule,
  processTradingAutomations,
  type ExecutionRequest,
  type TradingAccount,
} from './trading/execution'
import type { AutomationRule, StopLossRule, TakeProfitRule } from './trading/automation'
import { createWallet } from './trading/wallet'
import { createPortfolio } from './trading/portfolio'

export type SimulationSpeed = 1 | 5 | 20 | 100

export const SIMULATION_SPEEDS: readonly SimulationSpeed[] = [
  1,
  5,
  20,
  100,
]

export interface SimulationControllerState {
  game: GameState
  history: MarketHistory
  tradingAccount: TradingAccount
  isPlaying: boolean
  speed: SimulationSpeed
}

/** Convert a displayed market price in rupees to integer paise. */
function rupeesToPaise(priceRupees: number): number {
  const pricePaise = Math.round(priceRupees * 100)
  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0) {
    throw new RangeError('Market price cannot be converted to valid paise')
  }
  return pricePaise
}

export function createSimulationController(
  game: GameState,
  history: MarketHistory = createMarketHistory(),
  tradingAccount: TradingAccount = createTradingAccount(
    createWallet('beginner'),
    createPortfolio(),
  ),
): SimulationControllerState {
  return {
    game,
    history,
    tradingAccount,
    isPlaying: false,
    speed: 1,
  }
}

export function placeControllerOrder(
  state: SimulationControllerState,
  request: ExecutionRequest,
  orderId: string,
): SimulationControllerState {
  const quote = state.game.quotes.find(
    (item) => item.stockId === request.stockId,
  )
  const stock = state.game.stocks.find(
    (item) => item.id === request.stockId,
  )

  if (!quote || !stock) {
    throw new Error(`Stock not found: ${String(request.stockId)}`)
  }

  const currentPricePaise = rupeesToPaise(quote.price)
  const upperCircuit = circuitLimits(
    quote.prevClose,
    stock.circuitBand,
    stock.tickSize,
  ).upper

  const tradingAccount = placeTradingOrder(
    state.tradingAccount,
    request,
    {
      stockId: quote.stockId,
      pricePaise: currentPricePaise,
      maxBuyPricePaise: rupeesToPaise(upperCircuit),
    },
    state.game.tick,
    orderId,
  )

  return { ...state, tradingAccount }
}

export function cancelControllerOrder(
  state: SimulationControllerState,
  orderId: string,
): SimulationControllerState {
  return {
    ...state,
    tradingAccount: cancelTradingOrder(state.tradingAccount, orderId),
  }
}

/** Register an automated exit against the latest game stock quote. */
export function addControllerAutomationRule(
  state: SimulationControllerState,
  rule: AutomationRule,
): SimulationControllerState {
  const stockExists = state.game.stocks.some(
    (stock) => stock.id === rule.stockId,
  )
  if (!stockExists) {
    throw new Error(`Stock not found: ${String(rule.stockId)}`)
  }

  return {
    ...state,
    tradingAccount: addTradingAutomationRule(state.tradingAccount, rule),
  }
}

/** Add a stop-loss / take-profit OCO pair through the simulation controller. */
export function addControllerOcoPair(
  state: SimulationControllerState,
  stopLossRule: StopLossRule,
  takeProfitRule: TakeProfitRule,
  groupId: string,
): SimulationControllerState {
  const stopLossStockExists = state.game.stocks.some(
    (stock) => stock.id === stopLossRule.stockId,
  )
  const takeProfitStockExists = state.game.stocks.some(
    (stock) => stock.id === takeProfitRule.stockId,
  )

  if (!stopLossStockExists) {
    throw new Error(`Stock not found: ${String(stopLossRule.stockId)}`)
  }
  if (!takeProfitStockExists) {
    throw new Error(`Stock not found: ${String(takeProfitRule.stockId)}`)
  }

  return {
    ...state,
    tradingAccount: addTradingOcoPair(
      state.tradingAccount,
      stopLossRule,
      takeProfitRule,
      groupId,
    ),
  }
}

export function cancelControllerAutomationRule(
  state: SimulationControllerState,
  ruleId: string,
): SimulationControllerState {
  return {
    ...state,
    tradingAccount: cancelTradingAutomationRule(
      state.tradingAccount,
      ruleId,
    ),
  }
}

export function playSimulation(
  state: SimulationControllerState,
): SimulationControllerState {
  if (state.isPlaying) return state
  return { ...state, isPlaying: true }
}

export function pauseSimulation(
  state: SimulationControllerState,
): SimulationControllerState {
  if (!state.isPlaying) return state
  return { ...state, isPlaying: false }
}

export function setSimulationSpeed(
  state: SimulationControllerState,
  speed: SimulationSpeed,
): SimulationControllerState {
  if (!SIMULATION_SPEEDS.includes(speed)) {
    throw new RangeError(`Unsupported simulation speed: ${speed}`)
  }
  if (state.speed === speed) return state
  return { ...state, speed }
}

/**
 * Advance the game and record every processed market minute.
 * Automation rules are evaluated before orders so a triggered rule's
 * newly-created market SELL can execute at that same minute's quote.
 */
export function advanceControllerByMinutes(
  state: SimulationControllerState,
  minutes: number,
): SimulationControllerState {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    throw new RangeError('minutes must be a non-negative safe integer')
  }
  if (minutes === 0) return state

  let game = state.game
  let history = state.history
  let tradingAccount = state.tradingAccount

  for (let i = 0; i < minutes; i++) {
    const processedTick = game.tick
    game = advanceGameMinutes(game, 1)

    if (marketPhase(processedTick, game.calendarSeed) === 'open') {
      const snapshots = game.quotes.map((quote) => ({
        stockId: quote.stockId,
        pricePaise: rupeesToPaise(quote.price),
        tick: processedTick,
      }))

      const automationResult = processTradingAutomations(
        tradingAccount,
        snapshots,
      )
      tradingAccount = automationResult.account

      const executionResult = processTradingOrders(
        tradingAccount,
        snapshots.map(({ stockId, pricePaise }) => ({
          stockId,
          pricePaise,
        })),
        processedTick,
      )
      tradingAccount = executionResult.account
    }

    history = recordMarketSnapshot(history, game, processedTick)
  }

  return {
    ...state,
    game,
    history,
    tradingAccount,
  }
}

export function advanceSimulationFrame(
  state: SimulationControllerState,
): SimulationControllerState {
  if (!state.isPlaying) return state
  return advanceControllerByMinutes(state, state.speed)
}

export function skipSimulationMinutes(
  state: SimulationControllerState,
  minutes: number,
): SimulationControllerState {
  return advanceControllerByMinutes(state, minutes)
}
