
/**
 * Serializable top-level state for one Livermore game.
 *
 * Keep this module independent of React, browser storage and the DOM
 * so the same state can later be saved locally or on a backend.
 */

import { makeTick, type Tick } from './clock'
import { generateStocks } from './market/generator'
import { createQuotes } from './market/priceModel'
import {
  NEUTRAL_CONTEXT,
  type MarketContext,
  type Quote,
  type Stock,
} from './market/types'
import { hashSeed, Rng } from './rng'

export const GAME_STATE_VERSION = 1

/** Default start: first simulated trading day. */
export const DEFAULT_START_TICK = makeTick(2026, 1, 5, 9, 15)

export interface GameState {
  version: number
  seed: string | number
  tick: Tick
  calendarSeed: number
  stocks: Stock[]
  quotes: Quote[]
  rngState: number
  marketContext: MarketContext
  lastSessionDayIndex: number | null
}

export interface CreateGameOptions {
  stockCount?: number
  startTick?: Tick
  marketContext?: MarketContext
}

/**
 * Create a new deterministic game.
 * Same seed and options produce the same initial state.
 */
export function createInitialGameState(
  seed: string | number,
  options: CreateGameOptions = {},
): GameState {
  const stockCount = options.stockCount ?? 25

  if (!Number.isInteger(stockCount) || stockCount < 1) {
    throw new RangeError('stockCount must be a positive integer')
  }

  const stocks = generateStocks(seed, stockCount)
  const quotes = createQuotes(stocks)
  const priceRng = new Rng(`${seed}:prices`)

  return {
    version: GAME_STATE_VERSION,
    seed,
    tick: options.startTick ?? DEFAULT_START_TICK,
    calendarSeed: hashSeed(`${seed}:calendar`),
    stocks,
    quotes,
    rngState: priceRng.getState(),
    marketContext: {
      ...(options.marketContext ?? NEUTRAL_CONTEXT),
    },
    lastSessionDayIndex: null,
  }
}

/** Restore the price generator from a saved game. */
export function restorePriceRng(
  state: Pick<GameState, 'seed' | 'rngState'>,
): Rng {
  const rng = new Rng(`${state.seed}:prices`)
  rng.setState(state.rngState)
  return rng
}

/** Capture the latest RNG checkpoint in a new state snapshot. */
export function capturePriceRng(
  state: GameState,
  rng: Rng,
): GameState {
  return {
    ...state,
    rngState: rng.getState(),
  }
}

/** Basic validation for imported or persisted saves. */
export function assertValidGameState(
  value: unknown,
): asserts value is GameState {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Game state must be an object')
  }

  const state = value as Partial<GameState>

  if (state.version !== GAME_STATE_VERSION) {
    throw new Error(
      `Unsupported game state version: ${String(state.version)}`,
    )
  }

  if (
    typeof state.seed !== 'string' &&
    typeof state.seed !== 'number'
  ) {
    throw new TypeError('Game state seed must be a string or number')
  }

  if (!Number.isSafeInteger(state.tick)) {
    throw new TypeError('Game state tick must be a safe integer')
  }

  if (
    !Number.isInteger(state.calendarSeed) ||
    !Number.isInteger(state.rngState)
  ) {
    throw new TypeError('Game state RNG and calendar seeds must be integers')
  }

  if (
    !Array.isArray(state.stocks) ||
    !Array.isArray(state.quotes)
  ) {
    throw new TypeError('Game state stocks and quotes must be arrays')
  }

  if (
    state.stocks.length === 0 ||
    state.stocks.length !== state.quotes.length
  ) {
    throw new Error(
      'Game state must contain matching, non-empty stocks and quotes',
    )
  }

  if (
    !state.marketContext ||
    typeof state.marketContext !== 'object'
  ) {
    throw new TypeError('Game state marketContext is missing')
  }
  if (
  state.lastSessionDayIndex !== null &&
  !Number.isSafeInteger(state.lastSessionDayIndex)
    ) {
  throw new TypeError('Game state lastSessionDayIndex must be an integer or null')
    }
}

