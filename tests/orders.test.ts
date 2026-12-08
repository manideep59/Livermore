
import { describe, expect, it } from 'vitest'

import { makeTick } from '../src/engine/clock'

import {
  cancelOrder,
  getPendingOrders,
  placeOrder,
  processOrders,
  type NewOrder,
  type OrderBook,
} from '../src/engine/trading/orders'

const tick = makeTick(2026, 1, 5, 9, 15)

function newMarketOrder(
  overrides: Partial<NewOrder> = {},
): NewOrder {
  return {
    id: 'ORD-001',
    stockId: 101,
    side: 'buy',
    type: 'market',
    quantity: 10,
    createdAt: tick,
    ...overrides,
  }
}

describe('order engine', () => {
  it('creates a pending market order', () => {
    const orders = placeOrder([], newMarketOrder())

    expect(orders).toHaveLength(1)
    expect(orders[0].status).toBe('pending')
    expect(orders[0].type).toBe('market')
  })

  it('creates a pending limit order', () => {
    const orders = placeOrder(
      [],
      newMarketOrder({
        type: 'limit',
        limitPricePaise: 15_000,
      }),
    )

    expect(orders[0].limitPricePaise).toBe(15_000)
    expect(orders[0].status).toBe('pending')
  })

  it('rejects an invalid quantity', () => {
    expect(() =>
      placeOrder([], newMarketOrder({ quantity: 0 })),
    ).toThrow(RangeError)

    expect(() =>
      placeOrder([], newMarketOrder({ quantity: 1.5 })),
    ).toThrow(RangeError)
  })

  it('requires a valid limit price for limit orders', () => {
    expect(() =>
      placeOrder([], newMarketOrder({ type: 'limit' })),
    ).toThrow(RangeError)

    expect(() =>
      placeOrder(
        [],
        newMarketOrder({
          type: 'limit',
          limitPricePaise: -100,
        }),
      ),
    ).toThrow(RangeError)
  })

  it('rejects a limit price on market orders', () => {
    expect(() =>
      placeOrder(
        [],
        newMarketOrder({ limitPricePaise: 15_000 }),
      ),
    ).toThrow('Market orders cannot have a limit price')
  })

  it('rejects duplicate order IDs', () => {
    const first = placeOrder([], newMarketOrder())

    expect(() =>
      placeOrder(first, newMarketOrder()),
    ).toThrow('Order ID already exists')
  })

  it('executes a market buy at the current price', () => {
    const orders = placeOrder([], newMarketOrder())

    const result = processOrders(orders, {
      stockId: 101,
      pricePaise: 15_000,
      tick,
    })

    expect(result.orders[0].status).toBe('filled')
    expect(result.orders[0].fillPricePaise).toBe(15_000)
    expect(result.fills).toHaveLength(1)
    expect(result.fills[0].notionalPaise).toBe(150_000)
  })

  it('executes a limit buy when market price is below the limit', () => {
    const orders = placeOrder(
      [],
      newMarketOrder({
        type: 'limit',
        limitPricePaise: 15_000,
      }),
    )

    const result = processOrders(orders, {
      stockId: 101,
      pricePaise: 14_500,
      tick,
    })

    expect(result.orders[0].status).toBe('filled')
    expect(result.fills[0].pricePaise).toBe(14_500)
  })

  it('does not execute a limit buy above its limit', () => {
    const orders = placeOrder(
      [],
      newMarketOrder({
        type: 'limit',
        limitPricePaise: 15_000,
      }),
    )

    const result = processOrders(orders, {
      stockId: 101,
      pricePaise: 15_100,
      tick,
    })

    expect(result.orders[0].status).toBe('pending')
    expect(result.fills).toHaveLength(0)
  })

  it('executes a limit sell when market price is above the limit', () => {
    const orders = placeOrder(
      [],
      newMarketOrder({
        side: 'sell',
        type: 'limit',
        limitPricePaise: 15_000,
      }),
    )

    const result = processOrders(orders, {
      stockId: 101,
      pricePaise: 15_500,
      tick,
    })

    expect(result.orders[0].status).toBe('filled')
    expect(result.fills[0].side).toBe('sell')
  })

  it('does not execute a limit sell below its limit', () => {
    const orders = placeOrder(
      [],
      newMarketOrder({
        side: 'sell',
        type: 'limit',
        limitPricePaise: 15_000,
      }),
    )

    const result = processOrders(orders, {
      stockId: 101,
      pricePaise: 14_500,
      tick,
    })

    expect(result.orders[0].status).toBe('pending')
    expect(result.fills).toHaveLength(0)
  })

  it('does not execute orders belonging to another stock', () => {
    const orders = placeOrder([], newMarketOrder())

    const result = processOrders(orders, {
      stockId: 202,
      pricePaise: 15_000,
      tick,
    })

    expect(result.orders[0].status).toBe('pending')
    expect(result.fills).toHaveLength(0)
  })

  it('does not execute an order before its creation tick', () => {
    const futureTick = tick + 5
    const orders = placeOrder(
      [],
      newMarketOrder({ createdAt: futureTick }),
    )

    const result = processOrders(orders, {
      stockId: 101,
      pricePaise: 15_000,
      tick,
    })

    expect(result.orders[0].status).toBe('pending')
    expect(result.fills).toHaveLength(0)
  })

  it('cancels a pending order', () => {
    const orders = placeOrder([], newMarketOrder())
    const cancelled = cancelOrder(orders, 'ORD-001')

    expect(cancelled[0].status).toBe('cancelled')
    expect(getPendingOrders(cancelled)).toHaveLength(0)
  })

  it('does not cancel an already filled order', () => {
    const orders = placeOrder([], newMarketOrder())

    const filled = processOrders(orders, {
      stockId: 101,
      pricePaise: 15_000,
      tick,
    })

    expect(() =>
      cancelOrder(filled.orders, 'ORD-001'),
    ).toThrow('Cannot cancel an order')
  })

  it('does not mutate the original order book', () => {
    const original: OrderBook = []
    const updated = placeOrder(original, newMarketOrder())

    expect(original).toEqual([])
    expect(updated).toHaveLength(1)
  })

  it('rejects an invalid market price', () => {
    const orders = placeOrder([], newMarketOrder())

    expect(() =>
      processOrders(orders, {
        stockId: 101,
        pricePaise: 0,
        tick,
      }),
    ).toThrow(RangeError)
  })

  it('rejects trade values that exceed safe integer limits', () => {
    const orders = placeOrder(
      [],
      newMarketOrder({
        quantity: Number.MAX_SAFE_INTEGER,
      }),
    )

    expect(() =>
      processOrders(orders, {
        stockId: 101,
        pricePaise: 2,
        tick,
      }),
    ).toThrow('Trade value exceeds safe integer limits')
  })
})
