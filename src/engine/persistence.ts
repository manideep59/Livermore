/**
 * Serializable controller snapshots and project-wide integrity checks.
 *
 * This module deliberately has no storage, browser, React or DOM dependency.
 * A future IndexedDB/backend adapter can persist the returned JSON string.
 */

import { assertValidGameState } from './state'
import type { SimulationControllerState } from './controller'
import { assertControllerOptionOrderIntegrity } from './controller'
import { assertValidWallet } from './trading/wallet'
import { assertValidPortfolio } from './trading/portfolio'
import { migrateControllerSnapshot, type SnapshotMigrationRegistry } from './snapshotMigrations'

export const CONTROLLER_SNAPSHOT_VERSION = 1

export interface ControllerSnapshot {
  snapshotVersion: number
  state: SimulationControllerState
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertStringArray(value: unknown, field: string): asserts value is string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new TypeError(`${field} must be an array of non-empty strings`)
  }
  if (new Set(value).size !== value.length) {
    throw new Error(`${field} cannot contain duplicate values`)
  }
}

function assertPositiveIntegerRecord(value: unknown, field: string): asserts value is Record<string, number> {
  if (!isRecord(value)) throw new TypeError(`${field} must be an object`)
  for (const [key, amount] of Object.entries(value)) {
    if (!key.trim() || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new TypeError(`${field} contains an invalid reservation`)
    }
  }
}

/** Validate a complete controller state before saving or after loading. */
export function assertValidSimulationControllerState(
  value: unknown,
): asserts value is SimulationControllerState {
  if (!isRecord(value)) throw new TypeError('Controller state must be an object')
  const state = value as unknown as SimulationControllerState

  assertValidGameState(state.game)
  assertValidWallet(state.tradingAccount?.wallet)
  assertValidPortfolio(state.tradingAccount?.portfolio)

  if (!isRecord(state.history)) throw new TypeError('Market history must be an object')
  const knownStockKeys = new Set(state.game.stocks.map((stock) => String(stock.id)))
  const candleIntervals = new Set(['1m', '5m', '15m', '30m', '1h', '1d'])
  for (const [stockId, candles] of Object.entries(state.history)) {
    if (!stockId.trim() || !knownStockKeys.has(stockId) || !Array.isArray(candles)) {
      throw new TypeError('Market history contains an unknown stock or invalid candle series')
    }
    let previousTick = Number.NEGATIVE_INFINITY
    for (const candle of candles) {
      if (!isRecord(candle)
        || String(candle.stockId) !== stockId
        || !candleIntervals.has(String(candle.interval))
        || !Number.isSafeInteger(candle.startTick)
        || (candle.startTick as number) > state.game.tick
        || !Number.isFinite(candle.open) || candle.open <= 0
        || !Number.isFinite(candle.high) || candle.high <= 0
        || !Number.isFinite(candle.low) || candle.low <= 0
        || !Number.isFinite(candle.close) || candle.close <= 0
        || !Number.isFinite(candle.volume) || candle.volume < 0
        || candle.high < Math.max(candle.open, candle.close, candle.low)
        || candle.low > Math.min(candle.open, candle.close, candle.high)
        || candle.startTick <= previousTick) {
        throw new Error(`Invalid or unordered candle history for stock ${stockId}`)
      }
      previousTick = candle.startTick as number
    }
  }

  const account = state.tradingAccount
  if (!isRecord(account)) throw new TypeError('Trading account must be an object')
  for (const field of ['orders', 'automationRules', 'ledger', 'settledOrderIds'] as const) {
    if (!Array.isArray(account[field])) throw new TypeError(`Trading account ${field} must be an array`)
  }
  assertStringArray(account.settledOrderIds, 'Settled order IDs')
  assertPositiveIntegerRecord(account.reservedCashByOrder, 'Stock cash reservations')
  assertPositiveIntegerRecord(account.reservedSharesByOrder, 'Stock share reservations')
  assertPositiveIntegerRecord(account.reservedSharesByAutomationRule, 'Automation share reservations')
  assertPositiveIntegerRecord(account.reservedSharesByOcoGroup, 'OCO share reservations')

  const stockOrderIds = new Set<string>()
  const stockOrdersById = new Map<string, Record<string, unknown>>()
  for (const order of account.orders) {
    if (!isRecord(order) || typeof order.id !== 'string' || !order.id.trim()
      || stockOrderIds.has(order.id)
      || !knownStockKeys.has(String(order.stockId))
      || !Number.isSafeInteger(order.quantity) || order.quantity <= 0
      || !Number.isSafeInteger(order.createdAt) || order.createdAt > state.game.tick
      || !['buy', 'sell'].includes(String(order.side))
      || !['market', 'limit'].includes(String(order.type))
      || !['pending', 'filled', 'cancelled'].includes(String(order.status))
      || (order.type === 'limit' && (!Number.isSafeInteger(order.limitPricePaise) || (order.limitPricePaise as number) <= 0))
      || (order.type === 'market' && order.limitPricePaise !== undefined)
      || (order.status === 'filled' && (!Number.isSafeInteger(order.filledAt)
        || (order.filledAt as number) < (order.createdAt as number)
        || (order.filledAt as number) > state.game.tick
        || !Number.isSafeInteger(order.fillPricePaise) || (order.fillPricePaise as number) <= 0))
      || (order.status !== 'filled' && (order.filledAt !== undefined || order.fillPricePaise !== undefined))) {
      throw new Error('Trading account contains an invalid or duplicate stock order')
    }
    stockOrderIds.add(order.id)
    stockOrdersById.set(order.id, order)
  }

  const stockFillOrderIds = new Set<string>()
  for (const fill of account.ledger) {
    if (!isRecord(fill) || typeof fill.orderId !== 'string'
      || stockFillOrderIds.has(fill.orderId)
      || !stockOrdersById.has(fill.orderId)
      || !Number.isSafeInteger(fill.quantity) || fill.quantity <= 0
      || !Number.isSafeInteger(fill.pricePaise) || fill.pricePaise <= 0
      || !Number.isSafeInteger(fill.notionalPaise)
      || fill.notionalPaise !== (fill.quantity as number) * (fill.pricePaise as number)
      || !Number.isSafeInteger(fill.executedAt)
      || String(fill.stockId) !== String(stockOrdersById.get(fill.orderId)?.stockId)
      || fill.side !== stockOrdersById.get(fill.orderId)?.side
      || fill.quantity !== stockOrdersById.get(fill.orderId)?.quantity
      || fill.executedAt !== stockOrdersById.get(fill.orderId)?.filledAt
      || fill.pricePaise !== stockOrdersById.get(fill.orderId)?.fillPricePaise) {
      throw new Error('Trading ledger contains an invalid or duplicate stock fill')
    }
    stockFillOrderIds.add(fill.orderId)
  }
  for (const order of account.orders) {
    if (order.status === 'filled' && !stockFillOrderIds.has(order.id)) {
      throw new Error(`Filled stock order has no ledger fill: ${order.id}`)
    }
    if (order.status !== 'filled' && stockFillOrderIds.has(order.id)) {
      throw new Error(`Unfilled stock order has a ledger fill: ${order.id}`)
    }
  }

  for (const [orderId, amount] of Object.entries(account.reservedCashByOrder)) {
    const order = account.orders.find((item) => item.id === orderId)
    if (!order || order.status !== 'pending' || order.side !== 'buy' || amount <= 0) {
      throw new Error(`Orphaned stock cash reservation: ${orderId}`)
    }
  }
  for (const [orderId, quantity] of Object.entries(account.reservedSharesByOrder)) {
    const order = account.orders.find((item) => item.id === orderId)
    if (!order || order.status !== 'pending' || order.side !== 'sell' || quantity <= 0) {
      throw new Error(`Orphaned stock share reservation: ${orderId}`)
    }
  }

  if (state.optionsAccount !== undefined) {
    const options = state.optionsAccount
    if (state.optionOrders !== undefined && !Array.isArray(state.optionOrders)) {
      throw new TypeError('Option orders must be an array')
    }
    assertPositiveIntegerRecord(state.reservedOptionCashByOrder ?? {}, 'Option cash reservations')
    assertPositiveIntegerRecord(state.reservedOptionMarginByOrder ?? {}, 'Option margin reservations')
    if (state.optionsConfig !== undefined
      && (!Number.isFinite(state.optionsConfig.riskFreeRate) || state.optionsConfig.riskFreeRate < 0)) {
      throw new TypeError('Options configuration is invalid')
    }
    if (!isRecord(options)) throw new TypeError('Options account must be an object')
    assertValidWallet(options.wallet)
    assertValidPortfolio(options.portfolio)
    if (JSON.stringify(options.wallet) !== JSON.stringify(account.wallet)
      || JSON.stringify(options.portfolio) !== JSON.stringify(account.portfolio)) {
      throw new Error('Stock and options accounts must share the same wallet and portfolio state')
    }
    if (!Array.isArray(options.optionPositions)
      || !Array.isArray(options.optionSettlements)
      || !Array.isArray(options.settledOptionPositionIds)
      || !Array.isArray(options.optionTradeLedger)
      || !Array.isArray(options.marginEvents)
      || !Array.isArray(options.forcedSquareOffEvents)
      || !['cash', 'physical'].includes(options.settlementStyle)
      || !Number.isSafeInteger(options.optionRealisedPnlPaise)) {
      throw new TypeError('Options account contains invalid state')
    }
    assertStringArray(options.settledOptionPositionIds, 'Settled option position IDs')
    const positionIds = new Set<string>()
    for (const position of options.optionPositions) {
      if (!isRecord(position) || typeof position.positionId !== 'string'
        || !position.positionId.trim() || positionIds.has(position.positionId)
        || !isRecord(position.contract) || typeof position.contract.id !== 'string'
        || !['long', 'short'].includes(String(position.side))
        || !Number.isSafeInteger(position.lots) || position.lots <= 0
        || !['open', 'settled', 'closed'].includes(String(position.status))) {
        throw new Error('Options account contains an invalid or duplicate position')
      }
      positionIds.add(position.positionId)
    }
    const tradeIds = new Set<string>()
    const optionFillIds = new Set<string>()
    for (const fill of options.optionTradeLedger) {
      if (!isRecord(fill) || typeof fill.tradeId !== 'string' || !fill.tradeId.trim()
        || tradeIds.has(fill.tradeId)
        || typeof fill.positionId !== 'string' || !fill.positionId.trim()
        || typeof fill.contractId !== 'string' || !fill.contractId.trim()
        || !['open-long', 'open-short', 'close-long', 'close-short'].includes(String(fill.action))
        || !Number.isSafeInteger(fill.quantity) || fill.quantity <= 0
        || !Number.isSafeInteger(fill.lots) || fill.lots <= 0
        || !Number.isSafeInteger(fill.premiumPaise) || fill.premiumPaise <= 0
        || !Number.isSafeInteger(fill.notionalPaise)
        || fill.notionalPaise !== (fill.quantity as number) * (fill.premiumPaise as number)
        || !Number.isSafeInteger(fill.executedAtTick) || (fill.executedAtTick as number) > state.game.tick
        || !Number.isSafeInteger(fill.realisedPnlPaise)
        || (fill.fillId !== undefined && (typeof fill.fillId !== 'string' || !fill.fillId.trim() || optionFillIds.has(fill.fillId)))
        || (fill.referencePremiumPaise !== undefined && (!Number.isSafeInteger(fill.referencePremiumPaise) || fill.referencePremiumPaise <= 0))
        || (fill.slippagePaise !== undefined && (!Number.isSafeInteger(fill.slippagePaise) || fill.slippagePaise < 0))) {
        throw new Error('Options trade ledger contains an invalid or duplicate fill')
      }
      tradeIds.add(fill.tradeId)
      if (typeof fill.fillId === 'string') optionFillIds.add(fill.fillId)
      if (fill.orderId !== undefined) {
        if (typeof fill.orderId !== 'string' || !fill.orderId.trim()
          || typeof fill.fillId !== 'string') {
          throw new Error('Options trade ledger contains an incomplete order/fill link')
        }
        const linkedOrder = (state.optionOrders ?? []).find((order) => order.id === fill.orderId)
        const linkedFill = linkedOrder?.fills.find((orderFill) => orderFill.fillId === fill.fillId)
        if (!linkedOrder || !linkedFill
          || linkedFill.lots !== fill.lots
          || linkedFill.quantity !== fill.quantity
          || linkedFill.premiumPaise !== fill.premiumPaise
          || linkedFill.notionalPaise !== fill.notionalPaise
          || linkedFill.executedAtTick !== fill.executedAtTick) {
          throw new Error(`Options trade ledger has a broken order/fill link: ${fill.tradeId}`)
        }
      }
    }
    assertControllerOptionOrderIntegrity(state)
  } else if ((state.optionOrders?.length ?? 0) > 0
    || Object.keys(state.reservedOptionCashByOrder ?? {}).length > 0
    || Object.keys(state.reservedOptionMarginByOrder ?? {}).length > 0) {
    throw new Error('Options orders or reservations exist without an options account')
  }

  if (typeof state.isPlaying !== 'boolean' || ![1, 5, 20, 100].includes(state.speed)) {
    throw new TypeError('Controller playback state is invalid')
  }
}

/** Convert a controller state into a versioned JSON snapshot. */
export function serializeSimulationControllerState(
  state: SimulationControllerState,
): string {
  assertValidSimulationControllerState(state)
  const snapshot: ControllerSnapshot = {
    snapshotVersion: CONTROLLER_SNAPSHOT_VERSION,
    state,
  }
  return JSON.stringify(snapshot)
}

/** Parse, version-check and validate a saved controller snapshot. */
export function restoreSimulationControllerState(
  serialized: string,
  migrations: SnapshotMigrationRegistry = {},
): SimulationControllerState {
  if (typeof serialized !== 'string' || serialized.length === 0) {
    throw new TypeError('Serialized controller snapshot must be a non-empty string')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(serialized)
  } catch {
    throw new SyntaxError('Serialized controller snapshot is not valid JSON')
  }
  const migrated = migrateControllerSnapshot(parsed, CONTROLLER_SNAPSHOT_VERSION, migrations)
  if (!isRecord(migrated)) throw new TypeError('Controller snapshot must be an object')
  assertValidSimulationControllerState(migrated.state)
  return migrated.state
}
