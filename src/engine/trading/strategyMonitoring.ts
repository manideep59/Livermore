/**
 * Strategy and automation event journal with deterministic summaries.
 */
import type { Tick } from '../clock'

export type StrategyEventType = 'triggered' | 'order-submitted' | 'partial-fill' | 'filled' | 'cancelled' | 'rejected' | 'risk-blocked'

export interface StrategyMonitorEvent {
  id: string
  strategyId: string
  tick: Tick
  type: StrategyEventType
  message: string
  orderId?: string
  notionalPaise?: number
  realisedPnlPaise?: number
}

export interface StrategyMonitorSummary {
  eventCount: number
  triggerCount: number
  fillCount: number
  rejectionCount: number
  riskBlockCount: number
  tradedNotionalPaise: number
  realisedPnlPaise: number
}

export function appendStrategyMonitorEvent(
  events: StrategyMonitorEvent[],
  event: StrategyMonitorEvent,
): StrategyMonitorEvent[] {
  if (!event.id.trim() || !event.strategyId.trim() || !event.message.trim()) throw new TypeError('Strategy monitor event identity and message are required')
  if (!Number.isSafeInteger(event.tick)) throw new TypeError('Strategy monitor tick must be a safe integer')
  if (events.some((item) => item.id === event.id)) throw new Error(`Duplicate strategy monitor event: ${event.id}`)
  if (event.notionalPaise !== undefined && (!Number.isSafeInteger(event.notionalPaise) || event.notionalPaise < 0)) throw new RangeError('Event notional must be non-negative integer paise')
  if (event.realisedPnlPaise !== undefined && !Number.isSafeInteger(event.realisedPnlPaise)) throw new RangeError('Event realised P&L must be integer paise')
  const previous = events[events.length - 1]
  if (previous && event.tick < previous.tick) throw new Error('Strategy monitor events must be chronological')
  return [...events, event]
}

export function summarizeStrategyMonitor(events: StrategyMonitorEvent[]): StrategyMonitorSummary {
  return events.reduce<StrategyMonitorSummary>((summary, event) => ({
    eventCount: summary.eventCount + 1,
    triggerCount: summary.triggerCount + (event.type === 'triggered' ? 1 : 0),
    fillCount: summary.fillCount + (event.type === 'filled' ? 1 : 0),
    rejectionCount: summary.rejectionCount + (event.type === 'rejected' ? 1 : 0),
    riskBlockCount: summary.riskBlockCount + (event.type === 'risk-blocked' ? 1 : 0),
    tradedNotionalPaise: summary.tradedNotionalPaise + (event.notionalPaise ?? 0),
    realisedPnlPaise: summary.realisedPnlPaise + (event.realisedPnlPaise ?? 0),
  }), {
    eventCount: 0, triggerCount: 0, fillCount: 0, rejectionCount: 0,
    riskBlockCount: 0, tradedNotionalPaise: 0, realisedPnlPaise: 0,
  })
}
