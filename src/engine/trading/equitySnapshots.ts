/**
 * Persistable combined equity snapshots for stock and options portfolios.
 * Values are integer paise; option marks are supplied by the caller.
 */
import type { Tick } from '../clock'
import type { StockId } from '../market/candles'

export interface EquitySnapshot {
  tick: Tick
  cashBalancePaise: number
  stockMarketValuePaise: number
  optionMarketValuePaise: number
  equityPaise: number
  stockUnrealisedPnlPaise: number
  optionUnrealisedPnlPaise: number
  realisedPnlPaise: number
  drawdownPaise: number
  drawdownBps: number
}

export interface StockMark {
  stockId: StockId
  quantity: number
  averageCostPaise: number
  markPricePaise: number
}

export interface OptionMark {
  positionId: string
  quantity: number
  averageEntryPremiumPaise: number
  markPremiumPaise: number
  side: 'long' | 'short'
}

function nonNegative(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${field} must be a non-negative safe integer`)
}

export function createEquitySnapshot(input: {
  tick: Tick
  cashBalancePaise: number
  stockMarks: StockMark[]
  optionMarks: OptionMark[]
  realisedPnlPaise: number
  previousPeakEquityPaise?: number
}): EquitySnapshot {
  if (!Number.isSafeInteger(input.tick)) throw new TypeError('Snapshot tick must be a safe integer')
  nonNegative(input.cashBalancePaise, 'Cash balance')
  if (!Number.isSafeInteger(input.realisedPnlPaise)) throw new RangeError('Realised P&L must be a safe integer')
  const stockMarketValuePaise = input.stockMarks.reduce((sum, mark) => {
    nonNegative(mark.quantity, 'Stock quantity')
    nonNegative(mark.averageCostPaise, 'Stock average cost')
    nonNegative(mark.markPricePaise, 'Stock mark price')
    const value = mark.quantity * mark.markPricePaise
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(sum + value)) throw new RangeError('Stock market value exceeds safe integer limits')
    return sum + value
  }, 0)
  const stockUnrealisedPnlPaise = input.stockMarks.reduce((sum, mark) => sum + mark.quantity * (mark.markPricePaise - mark.averageCostPaise), 0)
  const optionMarketValuePaise = input.optionMarks.reduce((sum, mark) => {
    nonNegative(mark.quantity, 'Option quantity')
    nonNegative(mark.averageEntryPremiumPaise, 'Option entry premium')
    nonNegative(mark.markPremiumPaise, 'Option mark premium')
    const value = mark.quantity * mark.markPremiumPaise * (mark.side === 'short' ? -1 : 1)
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(sum + value)) throw new RangeError('Option market value exceeds safe integer limits')
    return sum + value
  }, 0)
  const optionUnrealisedPnlPaise = input.optionMarks.reduce((sum, mark) => sum + mark.quantity * (mark.side === 'short' ? mark.averageEntryPremiumPaise - mark.markPremiumPaise : mark.markPremiumPaise - mark.averageEntryPremiumPaise), 0)
  const equityPaise = input.cashBalancePaise + stockMarketValuePaise + optionMarketValuePaise
  if (!Number.isSafeInteger(equityPaise) || !Number.isSafeInteger(stockUnrealisedPnlPaise) || !Number.isSafeInteger(optionUnrealisedPnlPaise)) throw new RangeError('Equity snapshot exceeds safe integer limits')
  const peak = Math.max(input.previousPeakEquityPaise ?? equityPaise, equityPaise)
  const drawdownPaise = peak - equityPaise
  const drawdownBps = peak > 0 ? Math.round(drawdownPaise * 10_000 / peak) : 0
  return {
    tick: input.tick,
    cashBalancePaise: input.cashBalancePaise,
    stockMarketValuePaise,
    optionMarketValuePaise,
    equityPaise,
    stockUnrealisedPnlPaise,
    optionUnrealisedPnlPaise,
    realisedPnlPaise: input.realisedPnlPaise,
    drawdownPaise,
    drawdownBps,
  }
}

export function appendEquitySnapshot(
  snapshots: EquitySnapshot[],
  snapshot: EquitySnapshot,
): EquitySnapshot[] {
  const previous = snapshots[snapshots.length - 1]
  if (previous && snapshot.tick <= previous.tick) throw new Error('Equity snapshots must be appended in increasing tick order')
  return [...snapshots, snapshot]
}

export function calculateMaximumDrawdownBps(snapshots: EquitySnapshot[]): number {
  let peak = 0
  let max = 0
  for (const snapshot of snapshots) {
    peak = Math.max(peak, snapshot.equityPaise)
    if (peak > 0) max = Math.max(max, Math.round((peak - snapshot.equityPaise) * 10_000 / peak))
  }
  return max
}
