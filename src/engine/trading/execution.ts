import type { StockId } from '../market/candles'
import type {
  Order,
  OrderSide,
  OrderType,
  TradeFill,
  PriceSnapshot,
} from './orders'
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
      order.status === 'pending'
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
  const nextReservedCash = { ...account.reservedCashByOrder }
  const nextReservedShares = { ...account.reservedSharesByOrder }

  if (request.side === 'buy') {
    const reservationPrice =
      request.type === 'limit'
        ? request.limitPricePaise!
        : currentQuote.maxBuyPricePaise ?? currentQuote.pricePaise

    const reservation = reservationPrice * request.quantity

    if (!Number.isSafeInteger(reservation)) {
      throw new Error('Order value exceeds the safe integer range')
    }

    if (getAvailableCash(nextWallet) < reservation) {
      throw new Error('Insufficient available cash')
    }

    nextWallet = reserveCash(nextWallet, reservation)
    nextReservedCash[orderId] = reservation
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
    createdAt: tick,
    status: 'pending',
  }

  return {
    ...account,
    wallet: nextWallet,
    orders: [...account.orders, order],
    reservedCashByOrder: nextReservedCash,
    reservedSharesByOrder: nextReservedShares,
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

  if (order.status !== 'pending') {
    throw new Error('Only pending orders can be cancelled')
  }

  let nextWallet = account.wallet
  const nextReservedCash = { ...account.reservedCashByOrder }
  const nextReservedShares = { ...account.reservedSharesByOrder }

  const reservedCash = nextReservedCash[orderId] ?? 0

  if (reservedCash > 0) {
    nextWallet = releaseReservedCash(nextWallet, reservedCash)
    delete nextReservedCash[orderId]
  }

  delete nextReservedShares[orderId]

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
  }
}

function canExecute(order: Order, pricePaise: number): boolean {
  if (order.type === 'market') {
    return true
  }

  if (order.limitPricePaise === undefined) {
    return false
  }

  if (order.side === 'buy') {
    return pricePaise <= order.limitPricePaise
  }

  return pricePaise >= order.limitPricePaise
}

export function processTradingOrders(
  account: TradingAccount,
  quotes: ExecutionQuote[],
  tick: number,
): ExecutionResult {
  const quoteMap = new Map(
    quotes.map((quote) => [keyOf(quote.stockId), quote]),
  )

  let nextAccount = account
  const fills: TradeFill[] = []
  const rejectedOrderIds: string[] = []

  for (const order of account.orders) {
    if (order.status !== 'pending' || tick < order.createdAt) {
      continue
    }

    const quote = quoteMap.get(keyOf(order.stockId))
    if (!quote) continue

    assertPrice(quote.pricePaise)
    if (!canExecute(order, quote.pricePaise)) continue

    const notionalPaise = quote.pricePaise * order.quantity
    if (!Number.isSafeInteger(notionalPaise)) {
      throw new Error('Trade value exceeds the safe integer range')
    }

    if (order.side === 'buy') {
      const reserved = nextAccount.reservedCashByOrder[order.id] ?? 0
      if (notionalPaise > reserved) {
        nextAccount = cancelTradingOrder(nextAccount, order.id)
        rejectedOrderIds.push(order.id)
        continue
      }
    } else {
      const reserved = nextAccount.reservedSharesByOrder[order.id] ?? 0
      if (reserved < order.quantity) {
        nextAccount = cancelTradingOrder(nextAccount, order.id)
        rejectedOrderIds.push(order.id)
        continue
      }
    }

    const fill = {
      id: `${order.id}:fill`,
      orderId: order.id,
      stockId: order.stockId,
      side: order.side,
      quantity: order.quantity,
      pricePaise: quote.pricePaise,
      notionalPaise,
      executedAt: tick,
    } as TradeFill

    let nextWallet = nextAccount.wallet
    let nextPortfolio = nextAccount.portfolio

    if (order.side === 'buy') {
      const reserved = nextAccount.reservedCashByOrder[order.id] ?? 0
      const unusedReservation = reserved - notionalPaise
      if (unusedReservation > 0) {
        nextWallet = releaseReservedCash(nextWallet, unusedReservation)
      }
      nextWallet = spendReservedCash(nextWallet, notionalPaise)
    } else {
      nextWallet = creditCash(nextWallet, notionalPaise)
    }

    nextPortfolio = applyTradeFill(nextPortfolio, fill)

    const nextReservedCash = { ...nextAccount.reservedCashByOrder }
    const nextReservedShares = { ...nextAccount.reservedSharesByOrder }
    delete nextReservedCash[order.id]
    delete nextReservedShares[order.id]

    nextAccount = {
      ...nextAccount,
      wallet: nextWallet,
      portfolio: nextPortfolio,
      orders: nextAccount.orders.map((item) =>
        item.id === order.id
          ? {
              ...item,
              status: 'filled' as const,
              filledAt: tick,
              fillPricePaise: quote.pricePaise,
            }
          : item,
      ),
      reservedCashByOrder: nextReservedCash,
      reservedSharesByOrder: nextReservedShares,
      ledger: [...nextAccount.ledger, fill],
      settledOrderIds: [...nextAccount.settledOrderIds, order.id],
    }

    fills.push(fill)
  }

  return {
    account: nextAccount,
    fills,
    rejectedOrderIds,
  }
}
