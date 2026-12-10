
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
import { createEconomicSimulation } from './economy/engine'
import type { EconomicSimulationState } from './economy/types'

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
  economic?: EconomicSimulationState
}

export interface CreateGameOptions {
  stockCount?: number
  startTick?: Tick
  marketContext?: MarketContext
  economicSimulation?: boolean
}

/**
 * Create a new deterministic game.
 * Same seed and options produce the same initial state.
 */
export function createInitialGameState(
  seed: string | number,
  options: CreateGameOptions = {},
): GameState {
  const stockCount = options.stockCount ?? 60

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
    economic: options.economicSimulation === false ? undefined : createEconomicSimulation(seed, stocks, options.startTick ?? DEFAULT_START_TICK),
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
  if (state.economic !== undefined) {
    const economic = state.economic as EconomicSimulationState
    if (!economic || economic.schemaVersion !== 1 || !Array.isArray(economic.profiles) || !Array.isArray(economic.companies) || !Array.isArray(economic.relationships) || !Array.isArray(economic.competitors) || !Array.isArray(economic.events) || !Array.isArray(economic.news) || !Array.isArray(economic.calendar) || !Array.isArray(economic.impacts) || !economic.announcementDriftByStock || typeof economic.announcementDriftByStock !== 'object' || !economic.marketDriftByStock || typeof economic.marketDriftByStock !== 'object') throw new TypeError('Economic simulation state is malformed')
    if (economic.profiles.length !== state.stocks.length || economic.companies.length !== state.stocks.length) throw new Error('Economic company universe must match the stock universe')
    if (!Number.isSafeInteger(economic.rngState) || !Number.isSafeInteger(economic.lastProcessedDay) || !Number.isSafeInteger(economic.nextEventSequence)) throw new TypeError('Economic simulation checkpoints are invalid')
    if (!economic.settings || !['classic', 'economic'].includes(economic.settings.mode) || !['slow', 'standard', 'advanced'].includes(economic.settings.newsPacing) || !['quiet', 'normal', 'active'].includes(economic.settings.eventFrequency) || typeof economic.settings.newsEnabled !== 'boolean' || typeof economic.settings.marketModulationEnabled !== 'boolean' || typeof economic.settings.fundamentalsEnabled !== 'boolean' || typeof economic.settings.supplyChainEnabled !== 'boolean') throw new TypeError('Economic simulation settings are invalid')
    const ids = new Set(state.stocks.map((stock) => stock.id))
    if (economic.profiles.some((profile) => !ids.has(profile.companyId)) || economic.companies.some((company) => !ids.has(company.companyId))) throw new Error('Economic state references an unknown company')
    if (economic.relationships.some((edge) => !ids.has(edge.supplierId) || !ids.has(edge.customerId) || edge.dependency < 0 || edge.dependency > 1)) throw new Error('Economic state contains an invalid business relationship')
    if (economic.competitors.some((edge) => !ids.has(edge.companyAId) || !ids.has(edge.companyBId) || edge.marketOverlap < 0 || edge.marketOverlap > 1)) throw new Error('Economic state contains an invalid competitor relationship')
    if (Object.values(economic.world).some((item) => typeof item === 'number' && !Number.isFinite(item))) throw new TypeError('Economic world contains a non-finite indicator')
    if (economic.companies.some((company) => Object.values(company).some((item) => typeof item === 'number' && !Number.isFinite(item)) || company.financialHealth < 0 || company.financialHealth > 100 || company.creditRisk < 0 || company.creditRisk > 1)) throw new TypeError('Economic company financials contain invalid values')
    if (economic.events.some((event) => !event.id || !Number.isSafeInteger(event.occurredAt) || !Number.isSafeInteger(event.announcedAt) || !Number.isSafeInteger(event.effectiveAt) || event.severity < 0 || event.severity > 1 || event.credibility < 0 || event.credibility > 1 || event.affectedCompanyIds.some((id) => !ids.has(id)))) throw new TypeError('Economic event history contains invalid records')
    if (economic.news.some((article) => !article.id || !article.eventId || !Number.isSafeInteger(article.publishedAt) || article.companyIds.some((id) => !ids.has(id)))) throw new TypeError('Economic news history contains invalid records')
    if (Object.values(economic.marketDriftByStock).some((value) => !Number.isFinite(value)) || Object.values(economic.announcementDriftByStock).some((value) => !Number.isFinite(value))) throw new TypeError('Economic market drift contains invalid values')
  }
  if (
  state.lastSessionDayIndex !== null &&
  !Number.isSafeInteger(state.lastSessionDayIndex)
    ) {
  throw new TypeError('Game state lastSessionDayIndex must be an integer or null')
    }
}

