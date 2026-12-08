
import { describe, expect, it } from 'vitest'

import {
  assertValidWallet,
  createWallet,
  creditCash,
  depositCash,
  getAvailableCash,
  INVESTOR_PROFILES,
  releaseReservedCash,
  reserveCash,
  spendReservedCash,
  withdrawCash,
  type InvestorLevel,
} from '../src/engine/trading/wallet'

describe('wallet engine', () => {
  it('defines all six investor profiles', () => {
    expect(Object.keys(INVESTOR_PROFILES)).toHaveLength(6)
  })

  it('creates a beginner wallet with ₹1 lakh', () => {
    const wallet = createWallet('beginner')

    expect(wallet.startingCapitalPaise).toBe(10_000_000)
    expect(wallet.cashBalancePaise).toBe(10_000_000)
    expect(wallet.reservedCashPaise).toBe(0)
  })

  it('creates an intermediate wallet with ₹5 lakh', () => {
    const wallet = createWallet('intermediate')

    expect(wallet.cashBalancePaise).toBe(50_000_000)
  })

  it('creates a standard wallet with ₹10 lakh', () => {
    const wallet = createWallet('standard')

    expect(wallet.cashBalancePaise).toBe(100_000_000)
  })

  it('creates an advanced wallet with ₹25 lakh', () => {
    const wallet = createWallet('advanced')

    expect(wallet.cashBalancePaise).toBe(250_000_000)
  })

  it('creates a master wallet with ₹1 crore', () => {
    const wallet = createWallet('master')

    expect(wallet.cashBalancePaise).toBe(1_000_000_000)
  })

  it('creates an institutional wallet with ₹5 crore', () => {
    const wallet = createWallet('institutional')

    expect(wallet.cashBalancePaise).toBe(5_000_000_000)
  })

  it('calculates available cash after reservations', () => {
    const wallet = reserveCash(createWallet('beginner'), 20_000)

    expect(wallet.cashBalancePaise).toBe(10_000_000)
    expect(getAvailableCash(wallet)).toBe(9_980_000)
  })

  it('supports deposits', () => {
    const wallet = depositCash(createWallet('beginner'), 50_000)

    expect(wallet.cashBalancePaise).toBe(10_050_000)
    expect(getAvailableCash(wallet)).toBe(10_050_000)
  })

  it('supports withdrawals', () => {
    const wallet = withdrawCash(createWallet('beginner'), 50_000)

    expect(wallet.cashBalancePaise).toBe(9_950_000)
  })

  it('does not allow withdrawal of reserved cash', () => {
    const wallet = reserveCash(createWallet('beginner'), 50_000)

    expect(() => withdrawCash(wallet, 9_960_000)).toThrow(
      'Insufficient available cash',
    )
  })

  it('reserves cash without reducing total cash', () => {
    const wallet = reserveCash(createWallet('beginner'), 100_000)

    expect(wallet.cashBalancePaise).toBe(10_000_000)
    expect(wallet.reservedCashPaise).toBe(100_000)
    expect(getAvailableCash(wallet)).toBe(9_900_000)
  })

  it('does not reserve more than available cash', () => {
    const wallet = createWallet('beginner')

    expect(() => reserveCash(wallet, 10_000_001)).toThrow(
      'Insufficient available cash',
    )
  })

  it('releases reserved cash', () => {
    const reserved = reserveCash(createWallet('beginner'), 100_000)
    const released = releaseReservedCash(reserved, 40_000)

    expect(released.reservedCashPaise).toBe(60_000)
    expect(getAvailableCash(released)).toBe(9_940_000)
  })

  it('does not release more cash than reserved', () => {
    const wallet = reserveCash(createWallet('beginner'), 50_000)

    expect(() => releaseReservedCash(wallet, 60_000)).toThrow(
      'Cannot release more cash than is reserved',
    )
  })

  it('spends reserved cash when an order executes', () => {
    const reserved = reserveCash(createWallet('beginner'), 100_000)
    const spent = spendReservedCash(reserved, 75_000)

    expect(spent.cashBalancePaise).toBe(9_925_000)
    expect(spent.reservedCashPaise).toBe(25_000)
    expect(getAvailableCash(spent)).toBe(9_900_000)
  })

  it('does not spend more than reserved cash', () => {
    const wallet = reserveCash(createWallet('beginner'), 50_000)

    expect(() => spendReservedCash(wallet, 60_000)).toThrow(
      'Insufficient reserved cash',
    )
  })

  it('credits cash after a sale', () => {
    const wallet = creditCash(createWallet('beginner'), 125_050)

    expect(wallet.cashBalancePaise).toBe(10_125_050)
  })

  it('rejects invalid monetary amounts', () => {
    const wallet = createWallet('beginner')

    expect(() => depositCash(wallet, 0)).toThrow(RangeError)
    expect(() => depositCash(wallet, -100)).toThrow(RangeError)
    expect(() => depositCash(wallet, 1.5)).toThrow(RangeError)
  })

  it('does not mutate the original wallet', () => {
    const original = createWallet('beginner')
    const deposited = depositCash(original, 100_000)

    expect(original.cashBalancePaise).toBe(10_000_000)
    expect(deposited.cashBalancePaise).toBe(10_100_000)
    expect(original).not.toBe(deposited)
  })

  it('supports JSON serialization and validation', () => {
    const wallet = createWallet('institutional')

    const loaded: unknown = JSON.parse(JSON.stringify(wallet))

    expect(() => assertValidWallet(loaded)).not.toThrow()
    expect(loaded).toEqual(wallet)
  })

  it('rejects an invalid investor level', () => {
    expect(() =>
      createWallet('expert' as InvestorLevel),
    ).toThrow('Unknown investor level')
  })

  it('rejects invalid saved wallets', () => {
    expect(() => assertValidWallet(null)).toThrow()
    expect(() =>
      assertValidWallet({
        investorLevel: 'beginner',
        startingCapitalPaise: 1,
        cashBalancePaise: 1,
        reservedCashPaise: 0,
      }),
    ).toThrow('starting capital does not match')
  })

  it('rejects a wallet with more reserved cash than total cash', () => {
    expect(() =>
      assertValidWallet({
        ...createWallet('beginner'),
        reservedCashPaise: 20_000_000,
      }),
    ).toThrow('Reserved cash cannot exceed total cash')
  })
})
