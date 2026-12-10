
/**
 * Simulation stepping engine.
 *
 * state.tick is the next simulated minute to process.
 * Each processed minute advances the clock by exactly one.
 *
 * The engine is deliberately independent of React and browser APIs.
 */

import {
  MARKET_OPEN,
  marketPhase,
  tickToParts,
  type Tick,
} from './clock'

import {
  openDay,
  stepTick,
} from './market/priceModel'

import {
  restorePriceRng,
  type GameState,
} from './state'
import { processEconomicDay, processEconomicMinute } from './economy/engine'

/**
 * Process exactly one simulated minute.
 */
export function advanceOneMinute(state: GameState): GameState {
  return advanceMinutes(state, 1)
}

/**
 * Process a specified number of simulated minutes.
 *
 * Closed-market minutes advance the clock but do not change prices.
 * Every open-market minute is processed in chronological order.
 */
export function advanceMinutes(
  state: GameState,
  minutes: number,
): GameState {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    throw new RangeError('minutes must be a non-negative safe integer')
  }

  if (minutes === 0) {
    return state
  }

  const rng = restorePriceRng(state)

  let quotes = state.quotes
  let economic = state.economic
  let lastSessionDayIndex = state.lastSessionDayIndex

  for (let i = 0; i < minutes; i++) {
    const currentTick: Tick = state.tick + i
    const parts = tickToParts(currentTick)
    if (economic && parts.dayIndex > economic.lastProcessedDay) economic = processEconomicDay(economic, currentTick)
    if (economic) economic = processEconomicMinute(economic, currentTick)

    if (marketPhase(currentTick, state.calendarSeed) !== 'open') {
      continue
    }

    // Open a new session once, before processing its first
    // simulated market minute.
    if (lastSessionDayIndex !== parts.dayIndex) {
      // The first session starts from the generated listing prices.
      // Later sessions receive an overnight price gap.
      if (lastSessionDayIndex !== null) {
        quotes = openDay(
          state.stocks,
          quotes,
          rng,
          state.marketContext,
          economic?.marketDriftByStock,
        )
      }

      lastSessionDayIndex = parts.dayIndex
    }

    const minuteOfSession = parts.minuteOfDay - MARKET_OPEN

    quotes = stepTick(
      state.stocks,
      quotes,
      rng,
      minuteOfSession,
      state.marketContext,
      economic?.marketDriftByStock,
    )
  }

  return {
    ...state,
    tick: state.tick + minutes,
    quotes,
    rngState: rng.getState(),
    lastSessionDayIndex,
    economic,
  }
}
