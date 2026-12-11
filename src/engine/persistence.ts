/**
 * Serializable controller snapshots and project-wide integrity checks.
 *
 * This module deliberately has no storage, browser, React or DOM dependency.
 * A future IndexedDB/backend adapter can persist the returned JSON string.
 */

import { assertValidGameState } from './state'
import { createEconomicSimulation } from './economy/engine'
import type { SimulationControllerState } from './controller'
import { assertControllerOptionOrderIntegrity } from './controller'
import { assertValidWallet } from './trading/wallet'
import { assertValidPortfolio } from './trading/portfolio'
import { migrateControllerSnapshot, type SnapshotMigrationRegistry } from './snapshotMigrations'
import { assertValidAdvancedTradingState, createAdvancedTradingState } from './trading/advancedTradingState'
import { DEFAULT_RISK_CONTROL_CONFIG } from './trading/riskControls'
import { DEFAULT_TRANSACTION_CHARGE_CONFIG } from './trading/charges'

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
  if (state.advancedTrading !== undefined) {
    assertValidAdvancedTradingState(state.advancedTrading)
    const knownAdvancedStockIds = new Set(state.game.stocks.map((stock) => String(stock.id)))
    for (const strategy of state.advancedTrading.strategies) {
      if (!knownAdvancedStockIds.has(String(strategy.stockId))) throw new Error(`Strategy references an unknown stock: ${strategy.id}`)
    }
    for (const rule of [...state.advancedTrading.conditionalEntryRules, ...state.advancedTrading.scheduledExitRules]) {
      if (!knownAdvancedStockIds.has(String(rule.stockId))) throw new Error(`Automation rule references an unknown stock: ${rule.id}`)
    }
    for (const plan of state.advancedTrading.optionStrategyPlans) {
      for (const leg of plan.legs) {
        if (!knownAdvancedStockIds.has(String(leg.contract.underlyingStockId))) throw new Error(`Options strategy references an unknown underlying: ${plan.id}`)
      }
    }
    for (const snapshot of state.advancedTrading.equitySnapshots) {
      if (snapshot.tick >= state.game.tick || !Number.isSafeInteger(snapshot.equityPaise)) throw new Error('Advanced equity snapshot is beyond the saved simulation clock or invalid')
    }
    for (const charge of state.advancedTrading.chargeLedger) {
      if (charge.tick > state.game.tick) throw new Error('Transaction charge record is beyond the saved simulation clock')
    }
  }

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
  if (account.reservedChargesByOrder !== undefined) assertPositiveIntegerRecord(account.reservedChargesByOrder, 'Stock transaction charge reservations')
  if (account.chargeLedger !== undefined && !Array.isArray(account.chargeLedger)) throw new TypeError('Transaction charge ledger must be an array')
  for (const [orderId, amount] of Object.entries(account.reservedChargesByOrder ?? {})) {
    const order = account.orders.find((item) => item.id === orderId)
    if (!order || order.side !== 'buy' || (order.status !== 'pending' && order.status !== 'partially-filled') || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error(`Orphaned stock charge reservation: ${orderId}`)
    }
  }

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
      || !['pending', 'partially-filled', 'filled', 'cancelled'].includes(String(order.status))
      || (order.type === 'limit' && (!Number.isSafeInteger(order.limitPricePaise) || (order.limitPricePaise as number) <= 0))
      || (order.type === 'market' && order.limitPricePaise !== undefined)
      || (order.reservationPricePaise !== undefined && (!Number.isSafeInteger(order.reservationPricePaise) || (order.reservationPricePaise as number) <= 0))
      || (order.status === 'filled' && (!Number.isSafeInteger(order.filledAt)
        || (order.filledAt as number) < (order.createdAt as number)
        || (order.filledAt as number) > state.game.tick
        || !Number.isSafeInteger(order.fillPricePaise) || (order.fillPricePaise as number) <= 0))
      || (order.status === 'partially-filled' && (!Number.isSafeInteger(order.filledQuantity) || (order.filledQuantity as number) <= 0 || (order.filledQuantity as number) >= (order.quantity as number) || !Number.isSafeInteger(order.remainingQuantity) || (order.remainingQuantity as number) !== (order.quantity as number) - (order.filledQuantity as number)))
      || (order.status === 'pending' && order.filledQuantity !== undefined && order.filledQuantity !== 0)
      || (order.status === 'pending' && order.fillPricePaise !== undefined)
      || (order.status !== 'filled' && order.filledAt !== undefined)) {
      throw new Error('Trading account contains an invalid or duplicate stock order')
    }
    stockOrderIds.add(order.id)
    stockOrdersById.set(order.id, order)
  }

  const stockFillIds = new Set<string>()
  const stockFillsByOrder = new Map<string, { quantity: number; notional: number; latestTick: number }>()
  for (const fill of account.ledger) {
    if (!isRecord(fill) || typeof fill.orderId !== 'string'
      || !stockOrdersById.has(fill.orderId)
      || (fill.fillId !== undefined && (typeof fill.fillId !== 'string' || !fill.fillId.trim()))
      || !Number.isSafeInteger(fill.quantity) || fill.quantity <= 0
      || !Number.isSafeInteger(fill.pricePaise) || fill.pricePaise <= 0
      || !Number.isSafeInteger(fill.notionalPaise)
      || fill.notionalPaise !== (fill.quantity as number) * (fill.pricePaise as number)
      || !Number.isSafeInteger(fill.executedAt)
      || String(fill.stockId) !== String(stockOrdersById.get(fill.orderId)?.stockId)
      || fill.side !== stockOrdersById.get(fill.orderId)?.side
      || (fill.referencePricePaise !== undefined && (!Number.isSafeInteger(fill.referencePricePaise) || (fill.referencePricePaise as number) <= 0))
      || (fill.slippagePaise !== undefined && (!Number.isSafeInteger(fill.slippagePaise) || (fill.slippagePaise as number) < 0))
      || (fill.referencePricePaise !== undefined && fill.slippagePaise !== undefined && fill.slippagePaise !== Math.abs((fill.pricePaise as number) - (fill.referencePricePaise as number)))) {
      throw new Error('Trading ledger contains an invalid stock fill')
    }
    const fillIdentity = (fill.fillId as string | undefined) ?? fill.orderId
    if (stockFillIds.has(fillIdentity)) throw new Error('Trading ledger contains a duplicate stock fill')
    stockFillIds.add(fillIdentity)
    const aggregate = stockFillsByOrder.get(fill.orderId) ?? { quantity: 0, notional: 0, latestTick: fill.executedAt as number }
    aggregate.quantity += fill.quantity as number
    aggregate.notional += fill.notionalPaise as number
    aggregate.latestTick = Math.max(aggregate.latestTick, fill.executedAt as number)
    if (!Number.isSafeInteger(aggregate.quantity) || !Number.isSafeInteger(aggregate.notional)) {
      throw new Error('Trading ledger aggregate exceeds safe integer limits')
    }
    stockFillsByOrder.set(fill.orderId, aggregate)
  }
  for (const order of account.orders) {
    const aggregate = stockFillsByOrder.get(order.id)
    const filledQuantity = aggregate?.quantity ?? 0
    const filledNotional = aggregate?.notional ?? 0
    if (order.status === 'filled' && filledQuantity !== order.quantity) {
      throw new Error(`Filled stock order has no ledger fill or has incomplete ledger fills: ${order.id}`)
    }
    if ((order.status === 'partially-filled' || order.status === 'cancelled') && filledQuantity >= order.quantity) {
      throw new Error(`Partially-filled stock order has invalid ledger quantity: ${order.id}`)
    }
    if (order.status === 'pending' && filledQuantity !== 0) {
      throw new Error(`Pending stock order unexpectedly has ledger fills: ${order.id}`)
    }
    if (order.remainingQuantity !== undefined && order.remainingQuantity !== order.quantity - filledQuantity) {
      throw new Error(`Stock order remaining quantity does not match its ledger: ${order.id}`)
    }
    if (order.filledNotionalPaise !== undefined && order.filledNotionalPaise !== filledNotional) {
      throw new Error(`Stock order filled notional does not match its ledger: ${order.id}`)
    }
    if (order.reservationPricePaise !== undefined && order.side !== 'buy') {
      throw new Error(`Non-BUY stock order has a cash reservation price: ${order.id}`)
    }
    if (filledQuantity > 0) {
      if (order.filledQuantity !== undefined && order.filledQuantity !== filledQuantity) {
        throw new Error(`Stock order filled quantity does not match its ledger: ${order.id}`)
      }
      if (order.fillPricePaise !== undefined && order.fillPricePaise !== Math.round(filledNotional / filledQuantity)) {
        throw new Error(`Stock order average fill price does not match its ledger: ${order.id}`)
      }
      if (order.status === 'filled' && order.filledAt !== aggregate?.latestTick) {
        throw new Error(`Stock order completion tick does not match its ledger: ${order.id}`)
      }
    }
  }

  for (const [orderId, amount] of Object.entries(account.reservedCashByOrder)) {
    const order = account.orders.find((item) => item.id === orderId)
    if (!order || (order.status !== 'pending' && order.status !== 'partially-filled') || order.side !== 'buy' || amount <= 0) {
      throw new Error(`Orphaned stock cash reservation: ${orderId}`)
    }
  }
  for (const [orderId, quantity] of Object.entries(account.reservedSharesByOrder)) {
    const order = account.orders.find((item) => item.id === orderId)
    if (!order || (order.status !== 'pending' && order.status !== 'partially-filled') || order.side !== 'sell' || quantity <= 0) {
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
        || !Number.isSafeInteger(position.lots) || position.lots < 0
        || (position.status !== 'closed' && position.lots === 0)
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
  const restored = migrated.state as SimulationControllerState
  // Backward-compatible extension for Step 10.10 state. Legacy snapshots gain
  // empty strategy/charge/equity records without changing prior trades.
  restored.advancedTrading ??= createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  restored.tradingAccount = {
    ...restored.tradingAccount,
    chargeConfig: restored.tradingAccount.chargeConfig ?? restored.advancedTrading.chargeConfig,
    chargeLedger: restored.tradingAccount.chargeLedger ?? [],
    reservedChargesByOrder: restored.tradingAccount.reservedChargesByOrder ?? {},
  }
  if (restored.optionsAccount) {
    restored.optionsAccount = {
      ...restored.optionsAccount,
      chargeConfig: restored.tradingAccount.chargeConfig,
      chargeLedger: restored.tradingAccount.chargeLedger,
      reservedChargesByOrder: restored.tradingAccount.reservedChargesByOrder,
    }
  }
  // Backward-compatible extension: older valid saves did not contain the economic subsystem.
  // Initialise it from the saved seed, stock universe and simulation clock without changing trading state.
  if (!restored.game.economic) {
    restored.game = { ...restored.game, economic: createEconomicSimulation(restored.game.seed, restored.game.stocks, restored.game.tick) }
  }
  assertValidSimulationControllerState(restored)
  return restored
}
