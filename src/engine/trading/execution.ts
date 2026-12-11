import type { StockId } from '../market/candles'
import { executeAgainstDepth, type MarketDepthSnapshot } from '../market/depth'
import type {
  Order,
  OrderSide,
  OrderType,
  TradeFill,
  PriceSnapshot,
} from './orders'
import {
  calculateTransactionCharges,
  applyTransactionCharges,
  type TransactionChargeConfig,
  type TransactionChargeRecord,
} from './charges'
import {
  getAvailableCash,
  reserveCash,
  releaseReservedCash,
  spendReservedCash,
  creditCash,
  type Wallet,
} from './wallet'
import {
  applyTradeFill,
  type Portfolio,
} from './portfolio'
import {
  addAutomationRule,
  cancelAutomationRule,
  pairStopLossAndTakeProfit,
  processAutomationRules,
  type AutomationRule,
  type AutomationTrigger,
} from './automation'

export interface ExecutionRequest {
  stockId: StockId
  side: OrderSide
  type: OrderType
  quantity: number
  limitPricePaise?: number
}

export interface ExecutionQuote {
  stockId: StockId
  pricePaise: number
  maxBuyPricePaise?: number
  minSellPricePaise?: number
  depth?: MarketDepthSnapshot
}

export interface TradingAccount {
  wallet: Wallet
  portfolio: Portfolio
  orders: Order[]
  reservedCashByOrder: Record<string, number>
  reservedSharesByOrder: Record<string, number>
  automationRules: AutomationRule[]
  reservedSharesByAutomationRule: Record<string, number>
  /** One share reservation per active OCO pair, keyed by group ID. */
  reservedSharesByOcoGroup: Record<string, number>
  ledger: TradeFill[]
  settledOrderIds: string[]
  chargeConfig?: TransactionChargeConfig
  chargeLedger?: TransactionChargeRecord[]
  reservedChargesByOrder?: Record<string, number>
}

export interface ExecutionResult {
  account: TradingAccount
  fills: TradeFill[]
  rejectedOrderIds: string[]
}

export interface AutomationExecutionResult {
  account: TradingAccount
  triggers: AutomationTrigger[]
}

function keyOf(stockId: StockId): string {
  return String(stockId)
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive safe integer`)
  }
}

function assertPrice(pricePaise: number): void {
  assertPositiveInteger(pricePaise, 'Price')
}

export function createTradingAccount(
  wallet: Wallet,
  portfolio: Portfolio,
): TradingAccount {
  return {
    wallet,
    portfolio,
    orders: [],
    reservedCashByOrder: {},
    reservedSharesByOrder: {},
    automationRules: [],
    reservedSharesByAutomationRule: {},
    reservedSharesByOcoGroup: {},
    ledger: [],
    settledOrderIds: [],
    chargeLedger: [],
    reservedChargesByOrder: {},
  }
}

function getReservedShares(
  account: TradingAccount,
  stockId: StockId,
): number {
  const orderReservations = account.orders.reduce((total, order) => {
    if (
      order.stockId === stockId &&
      order.side === 'sell' &&
      (order.status === 'pending' || order.status === 'partially-filled')
    ) {
      return total + (account.reservedSharesByOrder[order.id] ?? 0)
    }
    return total
  }, 0)

  const seenOcoGroups = new Set<string>()
  const automationReservations = account.automationRules.reduce(
    (total, rule) => {
      if (rule.stockId !== stockId || rule.status !== 'active') {
        return total
      }

      if (rule.ocoGroupId) {
        if (seenOcoGroups.has(rule.ocoGroupId)) {
          return total
        }

        seenOcoGroups.add(rule.ocoGroupId)
        return total + (account.reservedSharesByOcoGroup[rule.ocoGroupId] ?? 0)
      }

      return total + (account.reservedSharesByAutomationRule[rule.id] ?? 0)
    },
    0,
  )

  return orderReservations + automationReservations
}

function getOwnedShares(
  portfolio: Portfolio,
  stockId: StockId,
): number {
  return portfolio.holdings[keyOf(stockId)]?.quantity ?? 0
}

/** Add an active exit rule and reserve its shares immediately. */
export function addTradingAutomationRule(
  account: TradingAccount,
  rule: AutomationRule,
): TradingAccount {
  if (rule.status !== 'active') {
    throw new Error('Only active automation rules can be added')
  }

  const owned = getOwnedShares(account.portfolio, rule.stockId)
  const alreadyReserved = getReservedShares(account, rule.stockId)

  if (owned - alreadyReserved < rule.quantity) {
    throw new Error('Insufficient available shares for automation rule')
  }

  const automationRules = addAutomationRule(account.automationRules, rule)

  return {
    ...account,
    automationRules,
    reservedSharesByAutomationRule: {
      ...account.reservedSharesByAutomationRule,
      [rule.id]: rule.quantity,
    },
  }
}

/**
 * Add a stop-loss / take-profit OCO pair.
 * The two rules share one reservation, keyed by groupId.
 */
export function addTradingOcoPair(
  account: TradingAccount,
  stopLossRule: AutomationRule,
  takeProfitRule: AutomationRule,
  groupId: string,
): TradingAccount {
  if (stopLossRule.status !== 'active' || takeProfitRule.status !== 'active') {
    throw new Error('Only active automation rules can be added')
  }

  const owned = getOwnedShares(account.portfolio, stopLossRule.stockId)
  const alreadyReserved = getReservedShares(account, stopLossRule.stockId)

  if (owned - alreadyReserved < stopLossRule.quantity) {
    throw new Error('Insufficient available shares for OCO pair')
  }

  const withStopLoss = addAutomationRule(account.automationRules, stopLossRule)
  const withBothRules = addAutomationRule(withStopLoss, takeProfitRule)
  const pairedRules = pairStopLossAndTakeProfit(
    withBothRules,
    stopLossRule.id,
    takeProfitRule.id,
    groupId,
  )

  return {
    ...account,
    automationRules: pairedRules,
    reservedSharesByOcoGroup: {
      ...account.reservedSharesByOcoGroup,
      [groupId]: stopLossRule.quantity,
    },
  }
}

/** Cancel an active exit rule and release its reserved shares. */
export function cancelTradingAutomationRule(
  account: TradingAccount,
  ruleId: string,
): TradingAccount {
  const targetRule = account.automationRules.find((rule) => rule.id === ruleId)

  if (!targetRule) {
    throw new Error(`Automation rule not found: ${ruleId}`)
  }

  const automationRules = cancelAutomationRule(
    account.automationRules,
    ruleId,
  )
  const reservedSharesByAutomationRule = {
    ...account.reservedSharesByAutomationRule,
  }
  const reservedSharesByOcoGroup = {
    ...account.reservedSharesByOcoGroup,
  }

  if (targetRule.ocoGroupId) {
    delete reservedSharesByOcoGroup[targetRule.ocoGroupId]
  } else {
    delete reservedSharesByAutomationRule[ruleId]
  }

  return {
    ...account,
    automationRules,
    reservedSharesByAutomationRule,
    reservedSharesByOcoGroup,
  }
}

/**
 * Evaluate active rules and convert every trigger into a reserved market SELL.
 * The reservation moves from the rule to the order atomically.
 * The caller should then run processTradingOrders at the same simulation tick.
 */
export function processTradingAutomations(
  account: TradingAccount,
  snapshots: PriceSnapshot[],
): AutomationExecutionResult {
  const result = processAutomationRules(account.automationRules, snapshots)
  const nextReservedByRule = { ...account.reservedSharesByAutomationRule }
  const nextReservedByOcoGroup = { ...account.reservedSharesByOcoGroup }
  const nextReservedByOrder = { ...account.reservedSharesByOrder }
  const nextOrders = [...account.orders]

  for (const trigger of result.triggers) {
    const triggeredRule = account.automationRules.find(
      (rule) => rule.id === trigger.ruleId,
    )

    if (!triggeredRule) {
      throw new Error(`Triggered automation rule not found: ${trigger.ruleId}`)
    }

    const reserved = triggeredRule.ocoGroupId
      ? nextReservedByOcoGroup[triggeredRule.ocoGroupId] ?? 0
      : nextReservedByRule[trigger.ruleId] ?? 0

    if (reserved !== trigger.quantity) {
      throw new Error(
        `Automation share reservation is missing or invalid: ${trigger.ruleId}`,
      )
    }

    const orderId = `automation:${trigger.ruleId}`

    if (nextOrders.some((order) => order.id === orderId)) {
      throw new Error(`Automation order ID already exists: ${orderId}`)
    }

    nextOrders.push({
      id: orderId,
      stockId: trigger.stockId,
      side: 'sell',
      type: 'market',
      quantity: trigger.quantity,
      createdAt: trigger.triggeredAt,
      status: 'pending',
    })

    nextReservedByOrder[orderId] = reserved

    if (triggeredRule.ocoGroupId) {
      delete nextReservedByOcoGroup[triggeredRule.ocoGroupId]
    } else {
      delete nextReservedByRule[trigger.ruleId]
    }
  }

  return {
    account: {
      ...account,
      automationRules: result.rules,
      orders: nextOrders,
      reservedSharesByOrder: nextReservedByOrder,
      reservedSharesByAutomationRule: nextReservedByRule,
      reservedSharesByOcoGroup: nextReservedByOcoGroup,
    },
    triggers: result.triggers,
  }
}

export function placeTradingOrder(
  account: TradingAccount,
  request: ExecutionRequest,
  currentQuote: ExecutionQuote,
  tick: number,
  orderId: string,
): TradingAccount {
  if (!orderId.trim()) {
    throw new Error('Order ID is required')
  }

  if (account.orders.some((order) => order.id === orderId)) {
    throw new Error('Order ID already exists')
  }

  if (request.stockId !== currentQuote.stockId) {
    throw new Error('Quote does not match the requested stock')
  }

  assertPositiveInteger(request.quantity, 'Quantity')
  assertPrice(currentQuote.pricePaise)

  if (currentQuote.maxBuyPricePaise !== undefined) {
    assertPrice(currentQuote.maxBuyPricePaise)
    if (currentQuote.maxBuyPricePaise < currentQuote.pricePaise) {
      throw new Error('Maximum BUY price cannot be below the current price')
    }
  }

  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new Error('Invalid order tick')
  }

  if (request.type === 'limit') {
    if (request.limitPricePaise === undefined) {
      throw new Error('Limit orders require a limit price')
    }
    assertPrice(request.limitPricePaise)
  }

  if (request.type === 'market' && request.limitPricePaise !== undefined) {
    throw new Error('Market orders cannot have a limit price')
  }

  let nextWallet = account.wallet
  let reservationPricePaise: number | undefined
  const nextReservedCash = { ...account.reservedCashByOrder }
  const nextReservedShares = { ...account.reservedSharesByOrder }
  const nextReservedCharges = { ...(account.reservedChargesByOrder ?? {}) }

  if (request.side === 'buy') {
    reservationPricePaise = request.type === 'limit'
      ? request.limitPricePaise!
      : currentQuote.maxBuyPricePaise ?? currentQuote.pricePaise

    const reservation = reservationPricePaise * request.quantity

    if (!Number.isSafeInteger(reservation)) {
      throw new Error('Order value exceeds the safe integer range')
    }

    if (getAvailableCash(nextWallet) < reservation) {
      throw new Error('Insufficient available cash')
    }

    nextWallet = reserveCash(nextWallet, reservation)
    nextReservedCash[orderId] = reservation
    if (account.chargeConfig?.enabled) {
      const estimate = calculateTransactionCharges({
        instrument: 'equity',
        side: 'buy',
        notionalPaise: reservation,
        config: account.chargeConfig,
      }).totalPaise + 100
      if (estimate > 100) {
        nextWallet = reserveCash(nextWallet, estimate)
        nextReservedCharges[orderId] = estimate
      }
    }
  } else {
    const owned = getOwnedShares(account.portfolio, request.stockId)
    const alreadyReserved = getReservedShares(account, request.stockId)
    const availableShares = owned - alreadyReserved

    if (availableShares < request.quantity) {
      throw new Error('Insufficient available shares')
    }

    nextReservedShares[orderId] = request.quantity
  }

  const order: Order = {
    id: orderId,
    stockId: request.stockId,
    side: request.side,
    type: request.type,
    quantity: request.quantity,
    ...(request.limitPricePaise !== undefined
      ? { limitPricePaise: request.limitPricePaise }
      : {}),
    ...(reservationPricePaise !== undefined ? { reservationPricePaise } : {}),
    createdAt: tick,
    status: 'pending',
    filledQuantity: 0,
    remainingQuantity: request.quantity,
    filledNotionalPaise: 0,
  }

  return {
    ...account,
    wallet: nextWallet,
    orders: [...account.orders, order],
    reservedCashByOrder: nextReservedCash,
    reservedSharesByOrder: nextReservedShares,
    reservedChargesByOrder: nextReservedCharges,
  }
}

export function cancelTradingOrder(
  account: TradingAccount,
  orderId: string,
): TradingAccount {
  const order = account.orders.find((item) => item.id === orderId)

  if (!order) {
    throw new Error('Order not found')
  }

  if (order.status !== 'pending' && order.status !== 'partially-filled') {
    throw new Error('Only open orders can be cancelled')
  }

  let nextWallet = account.wallet
  const nextReservedCash = { ...account.reservedCashByOrder }
  const nextReservedShares = { ...account.reservedSharesByOrder }
  const nextReservedCharges = { ...(account.reservedChargesByOrder ?? {}) }

  const reservedCash = nextReservedCash[orderId] ?? 0

  if (reservedCash > 0) {
    nextWallet = releaseReservedCash(nextWallet, reservedCash)
    delete nextReservedCash[orderId]
  }

  delete nextReservedShares[orderId]
  const reservedCharges = nextReservedCharges[orderId] ?? 0
  if (reservedCharges > 0) nextWallet = releaseReservedCash(nextWallet, reservedCharges)
  delete nextReservedCharges[orderId]

  return {
    ...account,
    wallet: nextWallet,
    orders: account.orders.map((item) =>
      item.id === orderId
        ? { ...item, status: 'cancelled' as const }
        : item,
    ),
    reservedCashByOrder: nextReservedCash,
    reservedSharesByOrder: nextReservedShares,
    reservedChargesByOrder: nextReservedCharges,
  }
}

export function processTradingOrders(
  account: TradingAccount,
  quotes: ExecutionQuote[],
  tick: number,
): ExecutionResult {
  if (!Number.isSafeInteger(tick) || tick < 0) throw new Error('Invalid execution tick')
  const quoteMap = new Map(quotes.map((quote) => [keyOf(quote.stockId), quote]))
  let nextAccount = account
  const fills: TradeFill[] = []
  const rejectedOrderIds: string[] = []
  const remainingDepthByStock = new Map<string, MarketDepthSnapshot>()
  const queuedOrders = [...account.orders].filter((item) => item.status === 'pending' || item.status === 'partially-filled').sort((a, b) => {
    if (a.stockId !== b.stockId) return String(a.stockId).localeCompare(String(b.stockId))
    if (a.side !== b.side) return a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    if (a.type !== b.type) return a.type === 'market' ? -1 : 1
    if (a.type === 'limit' && b.type === 'limit' && a.limitPricePaise !== b.limitPricePaise) {
      return a.side === 'buy' ? (b.limitPricePaise ?? 0) - (a.limitPricePaise ?? 0) : (a.limitPricePaise ?? 0) - (b.limitPricePaise ?? 0)
    }
    return a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  })

  for (const originalOrder of queuedOrders) {
    const order = nextAccount.orders.find((item) => item.id === originalOrder.id) ?? originalOrder
    if ((order.status !== 'pending' && order.status !== 'partially-filled') || tick < order.createdAt) continue
    const quote = quoteMap.get(keyOf(order.stockId))
    if (!quote) continue
    assertPrice(quote.pricePaise)
    const remainingBefore = order.remainingQuantity ?? (order.quantity - (order.filledQuantity ?? 0))
    if (remainingBefore <= 0) continue

    const depth = remainingDepthByStock.get(keyOf(order.stockId)) ?? quote.depth ?? {
      stockId: Number(order.stockId), midPricePaise: quote.pricePaise, spreadPaise: 0,
      bids: [{ pricePaise: quote.pricePaise, quantity: remainingBefore, orderCount: 1 }],
      asks: [{ pricePaise: quote.pricePaise, quantity: remainingBefore, orderCount: 1 }],
      generatedAtTick: tick, bidQuantity: remainingBefore, askQuantity: remainingBefore, imbalance: 0,
    }
    const limitPricePaise = order.side === 'buy'
      ? quote.maxBuyPricePaise === undefined
        ? (order.type === 'limit' ? order.limitPricePaise : undefined)
        : Math.min(order.type === 'limit' ? order.limitPricePaise! : quote.maxBuyPricePaise, quote.maxBuyPricePaise)
      : quote.minSellPricePaise === undefined
        ? (order.type === 'limit' ? order.limitPricePaise : undefined)
        : Math.max(order.type === 'limit' ? order.limitPricePaise! : quote.minSellPricePaise, quote.minSellPricePaise)
    const execution = executeAgainstDepth({ depth, side: order.side, quantity: remainingBefore, limitPricePaise })
    if (execution.filledQuantity <= 0) continue

    const reservedCash = nextAccount.reservedCashByOrder[order.id] ?? 0
    const reservedShares = nextAccount.reservedSharesByOrder[order.id] ?? 0
    if (order.side === 'buy' && (reservedCash <= 0 || execution.notionalPaise > reservedCash)) {
      nextAccount = cancelTradingOrder(nextAccount, order.id)
      rejectedOrderIds.push(order.id)
      continue
    }
    if (order.side === 'sell' && reservedShares < execution.filledQuantity) {
      nextAccount = cancelTradingOrder(nextAccount, order.id)
      rejectedOrderIds.push(order.id)
      continue
    }

    let working = nextAccount
    const nextReservedCash = { ...working.reservedCashByOrder }
    const nextReservedShares = { ...working.reservedSharesByOrder }
    const nextReservedCharges = { ...(working.reservedChargesByOrder ?? {}) }
    let nextWallet = working.wallet
    if (order.side === 'buy') {
      nextWallet = spendReservedCash(nextWallet, execution.notionalPaise)
      const remainderReservation = reservedCash - execution.notionalPaise
      const requiredRemainder = order.reservationPricePaise !== undefined
        ? order.reservationPricePaise * (remainingBefore - execution.filledQuantity)
        : remainderReservation
      if (!Number.isSafeInteger(requiredRemainder)) throw new Error('Remaining BUY reservation exceeds safe integer limits')
      const excessReservation = remainderReservation - requiredRemainder
      if (excessReservation > 0) nextWallet = releaseReservedCash(nextWallet, excessReservation)
      if (requiredRemainder > 0) nextReservedCash[order.id] = requiredRemainder
      else delete nextReservedCash[order.id]
    } else {
      nextWallet = creditCash(nextWallet, execution.notionalPaise)
      const remainingReservation = reservedShares - execution.filledQuantity
      if (remainingReservation > 0) nextReservedShares[order.id] = remainingReservation
      else delete nextReservedShares[order.id]
    }

    const chargeBreakdown = working.chargeConfig?.enabled
      ? calculateTransactionCharges({ instrument: 'equity', side: order.side, notionalPaise: execution.notionalPaise, config: working.chargeConfig })
      : null
    if (chargeBreakdown && chargeBreakdown.totalPaise > 0) {
      if (order.side === 'buy') {
        const feeReserve = nextReservedCharges[order.id] ?? 0
        if (feeReserve < chargeBreakdown.totalPaise) {
          nextAccount = cancelTradingOrder(nextAccount, order.id)
          rejectedOrderIds.push(order.id)
          continue
        }
        nextWallet = spendReservedCash(nextWallet, chargeBreakdown.totalPaise)
        const remainingFeeReserve = feeReserve - chargeBreakdown.totalPaise
        if (remainingFeeReserve > 0) nextReservedCharges[order.id] = remainingFeeReserve
        else delete nextReservedCharges[order.id]
      } else {
        nextWallet = applyTransactionCharges(nextWallet, chargeBreakdown)
      }
    }

    let nextPortfolio = working.portfolio
    const fillRecords: TradeFill[] = execution.fills.map((depthFill, index) => {
      const fillId = `${order.id}:fill:${(working.ledger.filter((item) => item.orderId === order.id).length) + index + 1}`
      const fill: TradeFill = {
        orderId: order.id, fillId, stockId: order.stockId, side: order.side,
        quantity: depthFill.quantity, pricePaise: depthFill.pricePaise,
        notionalPaise: depthFill.notionalPaise, executedAt: tick,
        referencePricePaise: depth.midPricePaise,
        slippagePaise: Math.abs(depthFill.pricePaise - depth.midPricePaise),
      }
      nextPortfolio = applyTradeFill(nextPortfolio, fill)
      return fill
    })
    const consumedByPrice = new Map<number, number>()
    for (const depthFill of execution.fills) consumedByPrice.set(depthFill.pricePaise, (consumedByPrice.get(depthFill.pricePaise) ?? 0) + depthFill.quantity)
    const remainingSide = (order.side === 'buy' ? depth.asks : depth.bids).map((level) => ({
      ...level,
      quantity: Math.max(0, level.quantity - (consumedByPrice.get(level.pricePaise) ?? 0)),
    }))
    const remainingBids = order.side === 'sell' ? remainingSide : depth.bids
    const remainingAsks = order.side === 'buy' ? remainingSide : depth.asks
    const bidQuantity = remainingBids.reduce((sum, level) => sum + level.quantity, 0)
    const askQuantity = remainingAsks.reduce((sum, level) => sum + level.quantity, 0)
    remainingDepthByStock.set(keyOf(order.stockId), {
      ...depth, bids: remainingBids, asks: remainingAsks, bidQuantity, askQuantity,
      imbalance: (bidQuantity - askQuantity) / Math.max(1, bidQuantity + askQuantity),
    })
    const previousFilled = order.filledQuantity ?? 0
    const previousNotional = order.filledNotionalPaise ?? ((order.fillPricePaise ?? 0) * previousFilled)
    const filledQuantity = previousFilled + execution.filledQuantity
    const filledNotionalPaise = previousNotional + execution.notionalPaise
    if (!Number.isSafeInteger(filledQuantity) || !Number.isSafeInteger(filledNotionalPaise)) {
      throw new Error('Cumulative order execution exceeds safe integer limits')
    }
    const remainingQuantity = order.quantity - filledQuantity
    const isComplete = remainingQuantity === 0

    // Release unused market/limit BUY reservation only when the order is complete.
    if (isComplete && order.side === 'buy') {
      const unused = nextReservedCash[order.id] ?? 0
      if (unused > 0) nextWallet = releaseReservedCash(nextWallet, unused)
      delete nextReservedCash[order.id]
    }
    if (isComplete) delete nextReservedShares[order.id]
    if (isComplete) {
      const unusedFeeReserve = nextReservedCharges[order.id] ?? 0
      if (unusedFeeReserve > 0) nextWallet = releaseReservedCash(nextWallet, unusedFeeReserve)
      delete nextReservedCharges[order.id]
    }

    nextAccount = {
      ...working,
      wallet: nextWallet,
      portfolio: nextPortfolio,
      orders: working.orders.map((item) => item.id === order.id ? {
        ...item,
        status: isComplete ? 'filled' as const : 'partially-filled' as const,
        filledQuantity,
        remainingQuantity,
        filledNotionalPaise,
        fillPricePaise: Math.round(filledNotionalPaise / filledQuantity),
        ...(isComplete ? { filledAt: tick } : {}),
      } : item),
      reservedCashByOrder: nextReservedCash,
      reservedSharesByOrder: nextReservedShares,
      reservedChargesByOrder: nextReservedCharges,
      chargeLedger: chargeBreakdown && chargeBreakdown.totalPaise > 0
        ? [...(working.chargeLedger ?? []), {
            id: `${order.id}:charge:${tick}:${((working.chargeLedger ?? []).length + 1)}`,
            orderId: order.id,
            fillId: fillRecords[0]?.fillId,
            tick,
            breakdown: chargeBreakdown,
          }]
        : working.chargeLedger,
      ledger: [...working.ledger, ...fillRecords],
      settledOrderIds: isComplete && !working.settledOrderIds.includes(order.id)
        ? [...working.settledOrderIds, order.id]
        : working.settledOrderIds,
    }
    fills.push(...fillRecords)
  }

  return { account: nextAccount, fills, rejectedOrderIds }
}
