
/**
 * Livermore Portfolio & Holdings Engine
 *
 * Tracks share ownership, average purchase cost and realised
 * and unrealised profit/loss.
 *
 * Monetary values are stored in integer paise.
 */

import type { StockId } from '../market/candles'
import type { TradeFill } from './orders'

export interface Holding {
  stockId: StockId
  quantity: number
  totalCostPaise: number
}

export interface Portfolio {
  holdings: Record<string, Holding>
  realisedPnlPaise: number

  /** Applied order/fill identities, preventing duplicate execution accounting. */
  appliedOrderIds: string[]
}

export interface PortfolioSummary {
  totalInvestedPaise: number
  marketValuePaise: number
  unrealisedPnlPaise: number
  realisedPnlPaise: number
  totalPnlPaise: number
}

export function createPortfolio(): Portfolio {
  return {
    holdings: {},
    realisedPnlPaise: 0,
    appliedOrderIds: [],
  }
}

function getHoldingKey(stockId: StockId): string {
  return String(stockId)
}

function validateQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new RangeError('Quantity must be a positive safe integer')
  }
}

function validateMoney(amount: number, field: string): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer`)
  }
}

/** Average acquisition cost per share, expressed in paise. */
export function getAverageCostPaise(holding: Holding): number {
  if (holding.quantity <= 0) {
    throw new Error('Holding quantity must be positive')
  }

  return holding.totalCostPaise / holding.quantity
}

/**
 * Apply a completed trade to the portfolio.
 *
 * BUY:
 *   Adds shares and updates weighted-average cost.
 *
 * SELL:
 *   Removes shares and realises P&L using average-cost accounting.
 *
 * Duplicate fill identities (or legacy order IDs) are ignored to prevent double application.
 */
export function applyTradeFill(
  portfolio: Portfolio,
  fill: TradeFill,
): Portfolio {
  if (!fill.orderId.trim()) {
    throw new TypeError('Trade order ID cannot be empty')
  }

  if (
    typeof fill.stockId !== 'string' &&
    typeof fill.stockId !== 'number'
  ) {
    throw new TypeError('Invalid stock ID')
  }

  if (
    typeof fill.stockId === 'string' &&
    !fill.stockId.trim()
  ) {
    throw new TypeError('Stock ID cannot be empty')
  }

  if (
    fill.side !== 'buy' &&
    fill.side !== 'sell'
  ) {
    throw new TypeError('Invalid trade side')
  }

  validateQuantity(fill.quantity)
  validateMoney(fill.pricePaise, 'Trade price')
  validateMoney(fill.notionalPaise, 'Trade value')

  if (fill.pricePaise === 0) {
    throw new RangeError('Trade price must be greater than zero')
  }

  const expectedNotional = fill.quantity * fill.pricePaise

  if (
    !Number.isSafeInteger(expectedNotional) ||
    fill.notionalPaise !== expectedNotional
  ) {
    throw new Error('Trade value does not match quantity and price')
  }

  if (!Number.isSafeInteger(fill.executedAt)) {
    throw new TypeError('Execution tick must be a safe integer')
  }

  const applicationId = fill.fillId ?? fill.orderId
  if (portfolio.appliedOrderIds.includes(applicationId)) {
    return portfolio
  }

  const key = getHoldingKey(fill.stockId)
  const existing = portfolio.holdings[key]

  if (fill.side === 'buy') {
    const previousQuantity = existing?.quantity ?? 0
    const previousCost = existing?.totalCostPaise ?? 0

    const nextQuantity = previousQuantity + fill.quantity
    const nextCost = previousCost + fill.notionalPaise

    if (
      !Number.isSafeInteger(nextQuantity) ||
      !Number.isSafeInteger(nextCost)
    ) {
      throw new RangeError('Holding exceeds safe integer limits')
    }

    const updatedHolding: Holding = {
      stockId: fill.stockId,
      quantity: nextQuantity,
      totalCostPaise: nextCost,
    }

    return {
      ...portfolio,
      holdings: {
        ...portfolio.holdings,
        [key]: updatedHolding,
      },
      appliedOrderIds: [
        ...portfolio.appliedOrderIds,
        applicationId,
      ],
    }
  }

  if (!existing || existing.quantity < fill.quantity) {
    throw new Error('Insufficient shares to execute sell')
  }

  // Allocate the remaining cost basis proportionally.
  // Selling the entire position removes its exact remaining cost basis.
  const allocatedCostPaise =
    fill.quantity === existing.quantity
      ? existing.totalCostPaise
      : Math.round(
          existing.totalCostPaise *
          (fill.quantity / existing.quantity),
        )

  const realisedTradePnl =
    fill.notionalPaise - allocatedCostPaise

  const nextRealisedPnl =
    portfolio.realisedPnlPaise + realisedTradePnl

  if (!Number.isSafeInteger(nextRealisedPnl)) {
    throw new RangeError('Realised P&L exceeds safe integer limits')
  }

  const remainingQuantity = existing.quantity - fill.quantity
  const remainingCost = existing.totalCostPaise - allocatedCostPaise

  const nextHoldings = { ...portfolio.holdings }

  if (remainingQuantity === 0) {
    delete nextHoldings[key]
  } else {
    nextHoldings[key] = {
      ...existing,
      quantity: remainingQuantity,
      totalCostPaise: remainingCost,
    }
  }

  return {
    ...portfolio,
    holdings: nextHoldings,
    realisedPnlPaise: nextRealisedPnl,
    appliedOrderIds: [
      ...portfolio.appliedOrderIds,
      applicationId,
    ],
  }
}

/** Calculate unrealised P&L for one holding. */
export function calculateHoldingUnrealisedPnl(
  holding: Holding,
  currentPricePaise: number,
): number {
  validateMoney(currentPricePaise, 'Current market price')

  if (currentPricePaise === 0) {
    throw new RangeError('Current market price must be positive')
  }

  const marketValue = holding.quantity * currentPricePaise

  if (!Number.isSafeInteger(marketValue)) {
    throw new RangeError('Holding market value exceeds safe integer limits')
  }

  return marketValue - holding.totalCostPaise
}

/**
 * Calculate portfolio value using the latest market prices.
 *
 * The price map is keyed by String(stockId).
 * Every holding must have a corresponding market price.
 */
export function calculatePortfolioSummary(
  portfolio: Portfolio,
  marketPrices: Record<string, number>,
): PortfolioSummary {
  let totalInvestedPaise = 0
  let marketValuePaise = 0

  for (const [key, holding] of Object.entries(portfolio.holdings)) {
    const currentPrice = marketPrices[key]

    if (currentPrice === undefined) {
      throw new Error(`Missing market price for stock: ${key}`)
    }

    validateMoney(currentPrice, `Market price for ${key}`)

    if (currentPrice === 0) {
      throw new RangeError(`Market price for ${key} must be positive`)
    }

    const holdingMarketValue = holding.quantity * currentPrice

    if (!Number.isSafeInteger(holdingMarketValue)) {
      throw new RangeError('Portfolio market value exceeds safe integer limits')
    }

    totalInvestedPaise += holding.totalCostPaise
    marketValuePaise += holdingMarketValue
  }

  const unrealisedPnlPaise =
    marketValuePaise - totalInvestedPaise

  const totalPnlPaise =
    portfolio.realisedPnlPaise + unrealisedPnlPaise

  if (
    !Number.isSafeInteger(totalInvestedPaise) ||
    !Number.isSafeInteger(marketValuePaise) ||
    !Number.isSafeInteger(totalPnlPaise)
  ) {
    throw new RangeError('Portfolio summary exceeds safe integer limits')
  }

  return {
    totalInvestedPaise,
    marketValuePaise,
    unrealisedPnlPaise,
    realisedPnlPaise: portfolio.realisedPnlPaise,
    totalPnlPaise,
  }
}

/** Validate a portfolio loaded from a save file. */
export function assertValidPortfolio(
  value: unknown,
): asserts value is Portfolio {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Portfolio must be an object')
  }

  const portfolio = value as Partial<Portfolio>

  if (
    !portfolio.holdings ||
    typeof portfolio.holdings !== 'object' ||
    Array.isArray(portfolio.holdings)
  ) {
    throw new TypeError('Portfolio holdings must be an object')
  }

  if (!Array.isArray(portfolio.appliedOrderIds)) {
    throw new TypeError('Portfolio appliedOrderIds must be an array')
  }

  if (
    !Number.isSafeInteger(portfolio.realisedPnlPaise)
  ) {
    throw new TypeError('Portfolio realised P&L must be a safe integer')
  }

  if (
    portfolio.appliedOrderIds.some(
      (id) => typeof id !== 'string' || !id.trim(),
    ) ||
    new Set(portfolio.appliedOrderIds).size !==
      portfolio.appliedOrderIds.length
  ) {
    throw new TypeError('Portfolio contains invalid or duplicate order IDs')
  }

  for (const [key, holding] of Object.entries(portfolio.holdings)) {
    if (!holding || typeof holding !== 'object') {
      throw new TypeError(`Invalid holding: ${key}`)
    }

    if (key !== getHoldingKey(holding.stockId)) {
      throw new Error(`Holding key does not match stock ID: ${key}`)
    }

    validateQuantity(holding.quantity)
    validateMoney(holding.totalCostPaise, 'Holding cost')

    if (holding.totalCostPaise === 0) {
      throw new Error('Holding cost must be positive')
    }
  }
}
