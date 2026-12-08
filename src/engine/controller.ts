
import type { GameState } from './state'

import {
  advanceMinutes as advanceGameMinutes,
} from './step'

import {
  marketPhase,
} from './clock'

import {
  circuitLimits,
} from './market/circuits'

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
  type ExecutionRequest,
  type TradingAccount,
} from './trading/execution'

import {
  createWallet,
} from './trading/wallet'

import {
  createPortfolio,
} from './trading/portfolio'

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

/** Create a controller around a new or loaded game. */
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

/**
 * Place an order using the latest quote in the game.
 *
 * Market BUY orders reserve up to the current upper circuit price
 * to protect against a price increase before the next simulated tick.
 */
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

  return {
    ...state,
    tradingAccount,
  }
}

/** Cancel a pending order and release its reservations. */
export function cancelControllerOrder(
  state: SimulationControllerState,
  orderId: string,
): SimulationControllerState {
  return {
    ...state,
    tradingAccount: cancelTradingOrder(
      state.tradingAccount,
      orderId,
    ),
  }
}

export function playSimulation(
  state: SimulationControllerState,
): SimulationControllerState {
  if (state.isPlaying) {
    return state
  }

  return {
    ...state,
    isPlaying: true,
  }
}

export function pauseSimulation(
  state: SimulationControllerState,
): SimulationControllerState {
  if (!state.isPlaying) {
    return state
  }

  return {
    ...state,
    isPlaying: false,
  }
}

export function setSimulationSpeed(
  state: SimulationControllerState,
  speed: SimulationSpeed,
): SimulationControllerState {
  if (!SIMULATION_SPEEDS.includes(speed)) {
    throw new RangeError(
      `Unsupported simulation speed: ${speed}`,
    )
  }

  if (state.speed === speed) {
    return state
  }

  return {
    ...state,
    speed,
  }
}

/**
 * Advance the game and record every processed market minute.
 *
 * Trading orders are evaluated after each market price update.
 * Closed-market minutes do not execute orders.
 */
export function advanceControllerByMinutes(
  state: SimulationControllerState,
  minutes: number,
): SimulationControllerState {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    throw new RangeError(
      'minutes must be a non-negative safe integer',
    )
  }

  if (minutes === 0) {
    return state
  }

  let game = state.game
  let history = state.history
  let tradingAccount = state.tradingAccount

  for (let i = 0; i < minutes; i++) {
    // This is the minute currently being processed.
    const processedTick = game.tick

    // Advance the market by exactly one minute.
    game = advanceGameMinutes(game, 1)

    // Execute orders only during an open trading minute.
    if (
      marketPhase(processedTick, game.calendarSeed) === 'open'
    ) {
      const executionQuotes = game.quotes.map((quote) => ({
        stockId: quote.stockId,
        pricePaise: rupeesToPaise(quote.price),
      }))

      const executionResult = processTradingOrders(
        tradingAccount,
        executionQuotes,
        processedTick,
      )

      tradingAccount = executionResult.account
    }

    // Record the market snapshot for this processed minute.
    history = recordMarketSnapshot(
      history,
      game,
      processedTick,
    )
  }

  return {
    ...state,
    game,
    history,
    tradingAccount,
  }
}

/** Advance one controller update according to the selected speed. */
export function advanceSimulationFrame(
  state: SimulationControllerState,
): SimulationControllerState {
  if (!state.isPlaying) {
    return state
  }

  return advanceControllerByMinutes(state, state.speed)
}

/** Manually skip simulated minutes, whether playing or paused. */
export function skipSimulationMinutes(
  state: SimulationControllerState,
  minutes: number,
): SimulationControllerState {
  return advanceControllerByMinutes(state, minutes)
}
