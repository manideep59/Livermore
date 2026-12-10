
import type { Tick } from '../clock'
import type { StockId } from '../market/candles'

export type OrderSide = 'buy' | 'sell'
export type OrderType = 'market' | 'limit'
export type OrderStatus = 'pending' | 'partially-filled' | 'filled' | 'cancelled'

export interface Order {
  id: string
  stockId: StockId
  side: OrderSide
  type: OrderType
  quantity: number
  limitPricePaise?: number
  /** Per-share cash reservation ceiling for an open BUY order. */
  reservationPricePaise?: number
  createdAt: Tick
  status: OrderStatus
  /** Cumulative quantity executed across all fills. */
  filledQuantity?: number
  /** Quantity still resting in the book. */
  remainingQuantity?: number
  /** VWAP across fills, rounded to the nearest paise. */
  fillPricePaise?: number
  filledNotionalPaise?: number
  filledAt?: Tick
}

export interface NewOrder {
  id: string
  stockId: StockId
  side: OrderSide
  type: OrderType
  quantity: number
  limitPricePaise?: number
  createdAt: Tick
}

export interface PriceSnapshot {
  stockId: StockId
  pricePaise: number
  tick: Tick
}

export interface TradeFill {
  orderId: string
  /** Unique identity for each partial fill; legacy full fills may omit it. */
  fillId?: string
  stockId: StockId
  side: OrderSide
  quantity: number
  pricePaise: number
  notionalPaise: number
  executedAt: Tick
  /** Mid-price reference used to calculate adverse execution slippage. */
  referencePricePaise?: number
  slippagePaise?: number
}

export type OrderBook = Order[]

export interface OrderProcessingResult {
  orders: OrderBook
  fills: TradeFill[]
}

function validateStockId(stockId: StockId): void {
  if (
    typeof stockId === 'string' &&
    stockId.trim().length === 0
  ) {
    throw new TypeError('stockId cannot be empty')
  }

  if (
    typeof stockId === 'number' &&
    !Number.isSafeInteger(stockId)
  ) {
    throw new TypeError('Numeric stockId must be a safe integer')
  }
}

function validateOrderInput(input: NewOrder): void {
  if (!input.id.trim()) {
    throw new TypeError('Order ID cannot be empty')
  }

  validateStockId(input.stockId)

  if (input.side !== 'buy' && input.side !== 'sell') {
    throw new TypeError('Invalid order side')
  }

  if (input.type !== 'market' && input.type !== 'limit') {
    throw new TypeError('Invalid order type')
  }

  if (
    !Number.isSafeInteger(input.quantity) ||
    input.quantity <= 0
  ) {
    throw new RangeError('Order quantity must be a positive integer')
  }

  if (!Number.isSafeInteger(input.createdAt)) {
    throw new TypeError('Order creation tick must be a safe integer')
  }

  if (input.type === 'limit') {
    if (
      !Number.isSafeInteger(input.limitPricePaise) ||
      input.limitPricePaise! <= 0
    ) {
      throw new RangeError(
        'Limit orders require a positive integer limit price in paise',
      )
    }
  } else if (input.limitPricePaise !== undefined) {
    throw new Error('Market orders cannot have a limit price')
  }
}

/** Create a pending order and append it to the order book. */
export function placeOrder(
  orderBook: OrderBook,
  input: NewOrder,
): OrderBook {
  validateOrderInput(input)

  if (orderBook.some((order) => order.id === input.id)) {
    throw new Error(`Order ID already exists: ${input.id}`)
  }

  const order: Order = {
    ...input,
    status: 'pending',
  }

  return [...orderBook, order]
}

/** Return all currently pending orders. */
export function getPendingOrders(
  orderBook: OrderBook,
): Order[] {
  return orderBook.filter((order) => order.status === 'pending' || order.status === 'partially-filled')
}

/** Cancel a pending order. Filled or already-cancelled orders cannot be cancelled. */
export function cancelOrder(
  orderBook: OrderBook,
  orderId: string,
): OrderBook {
  const index = orderBook.findIndex(
    (order) => order.id === orderId,
  )

  if (index === -1) {
    throw new Error(`Order not found: ${orderId}`)
  }

  const order = orderBook[index]

  if (order.status !== 'pending' && order.status !== 'partially-filled') {
    throw new Error(`Cannot cancel an order with status: ${order.status}`)
  }

  const updated = [...orderBook]

  updated[index] = {
    ...order,
    status: 'cancelled',
  }

  return updated
}

function shouldExecute(
  order: Order,
  marketPricePaise: number,
): boolean {
  if (order.type === 'market') {
    return true
  }

  const limit = order.limitPricePaise!

  if (order.side === 'buy') {
    return marketPricePaise <= limit
  }

  return marketPricePaise >= limit
}

/**
 * Match pending orders against one stock's current market price.
 *
 * Orders execute at the current market price, provided their
 * market or limit conditions are satisfied.
 *
 * This initial engine supports full fills only.
 */
export function processOrders(
  orderBook: OrderBook,
  snapshot: PriceSnapshot,
): OrderProcessingResult {
  validateStockId(snapshot.stockId)

  if (
    !Number.isSafeInteger(snapshot.pricePaise) ||
    snapshot.pricePaise <= 0
  ) {
    throw new RangeError('Market price must be a positive integer in paise')
  }

  if (!Number.isSafeInteger(snapshot.tick)) {
    throw new TypeError('Market tick must be a safe integer')
  }

  const fills: TradeFill[] = []

  const updatedOrders = orderBook.map((order) => {
    if (
      order.status !== 'pending' ||
      order.stockId !== snapshot.stockId ||
      snapshot.tick < order.createdAt ||
      !shouldExecute(order, snapshot.pricePaise)
    ) {
      return order
    }

    const notionalPaise = order.quantity * snapshot.pricePaise

    if (!Number.isSafeInteger(notionalPaise)) {
      throw new RangeError('Trade value exceeds safe integer limits')
    }

    fills.push({
      orderId: order.id,
      stockId: order.stockId,
      side: order.side,
      quantity: order.quantity,
      pricePaise: snapshot.pricePaise,
      notionalPaise,
      executedAt: snapshot.tick,
    })

    return {
      ...order,
      status: 'filled' as const,
      filledAt: snapshot.tick,
      fillPricePaise: snapshot.pricePaise,
    }
  })

  return {
    orders: updatedOrders,
    fills,
  }
}
