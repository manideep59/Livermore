
import type { GameState } from './state'
import {
  advanceMinutes as advanceGameMinutes,
} from './step'

import {
  createMarketHistory,
  recordMarketSnapshot,
  type MarketHistory,
} from './market/history'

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
  isPlaying: boolean
  speed: SimulationSpeed
}

/** Create a controller around a newly created or loaded game. */
export function createSimulationController(
  game: GameState,
  history: MarketHistory = createMarketHistory(),
): SimulationControllerState {
  return {
    game,
    history,
    isPlaying: false,
    speed: 1,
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
 * This function is independent of play/pause. It is used by both
 * automatic frame advancement and manual skip-ahead.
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

  for (let i = 0; i < minutes; i++) {
    const processedTick = game.tick

    game = advanceGameMinutes(game, 1)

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
  }
}

/**
 * Advance one controller update.
 *
 * If playing, the controller advances by the selected speed.
 * If paused, nothing changes.
 */
export function advanceSimulationFrame(
  state: SimulationControllerState,
): SimulationControllerState {
  if (!state.isPlaying) {
    return state
  }

  return advanceControllerByMinutes(state, state.speed)
}

/**
 * Manually skip simulated minutes.
 *
 * This works whether the simulation is playing or paused.
 * The play/pause setting is preserved.
 */
export function skipSimulationMinutes(
  state: SimulationControllerState,
  minutes: number,
): SimulationControllerState {
  return advanceControllerByMinutes(state, minutes)
}
