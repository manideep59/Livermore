/**
 * Deterministic transaction-cost model for Livermore.
 *
 * Rates are modelling assumptions, not a statement of current exchange or
 * statutory rates. All amounts are integer paise and every component rounds
 * independently to the nearest paise.
 */
import type { Wallet } from './wallet'

export type ChargeInstrument = 'equity' | 'option'
export type ChargeSide = 'buy' | 'sell'

export interface InstrumentChargeRates {
  brokerageBps: number
  brokerageCapPaise: number
  sttBuyBps: number
  sttSellBps: number
  exchangeBps: number
  sebiBps: number
  stampDutyBuyBps: number
  gstBps: number
}

export interface TransactionChargeConfig {
  enabled: boolean
  equity: InstrumentChargeRates
  option: InstrumentChargeRates
}

export interface TransactionChargeRecord {
  id: string
  orderId: string
  fillId?: string
  tick: number
  breakdown: TransactionChargeBreakdown
}

export interface TransactionChargeBreakdown {
  instrument: ChargeInstrument
  side: ChargeSide
  notionalPaise: number
  brokeragePaise: number
  sttPaise: number
  exchangePaise: number
  sebiPaise: number
  stampDutyPaise: number
  gstPaise: number
  totalPaise: number
}

export const DEFAULT_TRANSACTION_CHARGE_CONFIG: TransactionChargeConfig = {
  enabled: false,
  equity: {
    brokerageBps: 3,
    brokerageCapPaise: 2_000,
    sttBuyBps: 0,
    sttSellBps: 10,
    exchangeBps: 3.45,
    sebiBps: 0.01,
    stampDutyBuyBps: 1.5,
    gstBps: 1_800,
  },
  option: {
    brokerageBps: 3,
    brokerageCapPaise: 2_000,
    sttBuyBps: 0,
    sttSellBps: 50,
    exchangeBps: 3.45,
    sebiBps: 0.01,
    stampDutyBuyBps: 3,
    gstBps: 1_800,
  },
}

function assertNonNegativeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer`)
  }
}

function assertBps(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 100_000) {
    throw new RangeError(`${field} must be a finite non-negative rate`)
  }
}

function chargeForBps(notionalPaise: number, bps: number): number {
  const value = Math.round(notionalPaise * bps / 10_000)
  if (!Number.isSafeInteger(value)) throw new RangeError('Transaction charge exceeds safe integer limits')
  return value
}

export function validateTransactionChargeConfig(config: TransactionChargeConfig): void {
  if (!config || typeof config.enabled !== 'boolean') throw new TypeError('Transaction charge configuration is invalid')
  for (const instrument of ['equity', 'option'] as const) {
    const rates = config[instrument]
    if (!rates) throw new TypeError(`Missing ${instrument} charge rates`)
    for (const key of ['brokerageBps', 'sttBuyBps', 'sttSellBps', 'exchangeBps', 'sebiBps', 'stampDutyBuyBps', 'gstBps'] as const) {
      assertBps(rates[key], `${instrument}.${key}`)
    }
    assertNonNegativeInteger(rates.brokerageCapPaise, `${instrument}.brokerageCapPaise`)
  }
}

export function calculateTransactionCharges(input: {
  instrument: ChargeInstrument
  side: ChargeSide
  notionalPaise: number
  config?: TransactionChargeConfig
}): TransactionChargeBreakdown {
  const config = input.config ?? DEFAULT_TRANSACTION_CHARGE_CONFIG
  validateTransactionChargeConfig(config)
  assertNonNegativeInteger(input.notionalPaise, 'Trade notional')
  if (input.notionalPaise === 0) throw new RangeError('Trade notional must be positive')
  if (input.instrument !== 'equity' && input.instrument !== 'option') throw new TypeError('Invalid charge instrument')
  if (input.side !== 'buy' && input.side !== 'sell') throw new TypeError('Invalid charge side')

  const rates = config[input.instrument]
  const brokeragePaise = config.enabled
    ? Math.min(rates.brokerageCapPaise, chargeForBps(input.notionalPaise, rates.brokerageBps))
    : 0
  const sttPaise = config.enabled
    ? chargeForBps(input.notionalPaise, input.side === 'buy' ? rates.sttBuyBps : rates.sttSellBps)
    : 0
  const exchangePaise = config.enabled ? chargeForBps(input.notionalPaise, rates.exchangeBps) : 0
  const sebiPaise = config.enabled ? chargeForBps(input.notionalPaise, rates.sebiBps) : 0
  const stampDutyPaise = config.enabled && input.side === 'buy'
    ? chargeForBps(input.notionalPaise, rates.stampDutyBuyBps)
    : 0
  const gstPaise = config.enabled
    ? chargeForBps(brokeragePaise + exchangePaise + sebiPaise, rates.gstBps)
    : 0
  const totalPaise = brokeragePaise + sttPaise + exchangePaise + sebiPaise + stampDutyPaise + gstPaise
  if (!Number.isSafeInteger(totalPaise)) throw new RangeError('Total transaction charges exceed safe integer limits')

  return {
    instrument: input.instrument,
    side: input.side,
    notionalPaise: input.notionalPaise,
    brokeragePaise,
    sttPaise,
    exchangePaise,
    sebiPaise,
    stampDutyPaise,
    gstPaise,
    totalPaise,
  }
}


/** Deduct a calculated charge from available wallet cash without touching reservations. */
export function applyTransactionCharges(wallet: Wallet, breakdown: TransactionChargeBreakdown): Wallet {
  assertNonNegativeInteger(breakdown.totalPaise, 'Total transaction charges')
  if (breakdown.totalPaise === 0) return wallet
  const availableCashPaise = wallet.cashBalancePaise - wallet.reservedCashPaise
  if (breakdown.totalPaise > availableCashPaise) {
    throw new Error('Insufficient available cash to pay transaction charges')
  }
  return { ...wallet, cashBalancePaise: wallet.cashBalancePaise - breakdown.totalPaise }
}
