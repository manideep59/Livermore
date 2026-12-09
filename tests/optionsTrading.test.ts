import { describe, expect, it } from 'vitest'
import { makeTick, MARKET_CLOSE, MINUTES_PER_DAY } from '../src/engine/clock'
import type { OptionContract } from '../src/engine/options/contracts'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { createWallet } from '../src/engine/trading/wallet'
import { createOptionsTradingAccount, processOptionExpiries } from '../src/engine/trading/optionsExecution'
import { executeOptionTrade } from '../src/engine/trading/optionsTrading'

const now = makeTick(2026, 1, 5, 10, 0)
const option: OptionContract = {
  id: 'STK1-EXP3-K10000-CE',
  underlyingStockId: 1,
  optionType: 'CE',
  strikePricePaise: 10_000,
  expiryDayIndex: 3,
  lotSize: 10,
}

function createAccount() {
  return createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
}

function quote(premiumPaise: number) {
  return {
    contractId: option.id,
    premiumPaise,
    observedAtTick: now,
    status: 'active' as const,
  }
}

describe('option trade execution', () => {
  it('opens a long position and debits the premium', () => {
    const result = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-long', contract: option, lots: 2,
      executedAtTick: now, quote: quote(500),
    })
    expect(result.account.wallet.cashBalancePaise).toBe(9_990_000)
    expect(result.position).toMatchObject({ side: 'long', lots: 2, averageEntryPremiumPaise: 500, status: 'open' })
    expect(result.fill.notionalPaise).toBe(10_000)
  })

  it('opens a short position, credits premium and reserves margin', () => {
    const result = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-short', contract: option, lots: 1,
      executedAtTick: now, quote: quote(600), marginRequiredPaise: 50_000,
    })
    expect(result.account.wallet.cashBalancePaise).toBe(10_006_000)
    expect(result.account.wallet.reservedCashPaise).toBe(50_000)
    expect(result.account.optionPositions[0]).toMatchObject({ side: 'short', lots: 1, marginReservedPaise: 50_000 })
  })

  it('rejects a short opening without an explicit margin requirement', () => {
    expect(() => executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-short', contract: option, lots: 1,
      executedAtTick: now, quote: quote(600),
    })).toThrow(/margin requirement/)
  })

  it('rejects a long purchase when available cash is insufficient', () => {
    const poor = {
      ...createAccount(),
      wallet: { ...createWallet('beginner'), cashBalancePaise: 100 },
    }
    expect(() => executeOptionTrade(poor, {
      tradeId: 't1', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: quote(500),
    })).toThrow(/Insufficient available cash/)
  })

  it('adds to an existing position using weighted-average premium', () => {
    const first = executeOptionTrade(createAccount(), {
      tradeId: 't1', positionId: 'position-1', action: 'open-long', contract: option,
      lots: 1, executedAtTick: now, quote: quote(400),
    })
    const second = executeOptionTrade(first.account, {
      tradeId: 't2', positionId: 'position-1', action: 'open-long', contract: option,
      lots: 3, executedAtTick: now, quote: quote(600),
    })
    expect(second.position.lots).toBe(4)
    expect(second.position.averageEntryPremiumPaise).toBe(550)
    expect(second.account.optionPositions).toHaveLength(1)
  })

  it('closes a long position and realises profit', () => {
    const opened = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: quote(400),
    })
    const closed = executeOptionTrade(opened.account, {
      tradeId: 't2', action: 'close-long', contract: option, lots: 1,
      positionId: 'option-position:t1', executedAtTick: now, quote: quote(650),
    })
    expect(closed.fill.realisedPnlPaise).toBe(2_500)
    expect(closed.account.optionRealisedPnlPaise).toBe(2_500)
    expect(closed.position.status).toBe('closed')
    expect(closed.position.lots).toBe(0)
  })

  it('closes a short position, releases margin and realises profit', () => {
    const opened = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-short', contract: option, lots: 2,
      executedAtTick: now, quote: quote(700), marginRequiredPaise: 80_000,
    })
    const closed = executeOptionTrade(opened.account, {
      tradeId: 't2', action: 'close-short', contract: option, lots: 2,
      positionId: 'option-position:t1', executedAtTick: now, quote: quote(500),
    })
    expect(closed.fill.realisedPnlPaise).toBe(4_000)
    expect(closed.account.wallet.reservedCashPaise).toBe(0)
    expect(closed.position.status).toBe('closed')
  })

  it('supports partial close and releases proportional short margin', () => {
    const opened = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-short', contract: option, lots: 4,
      executedAtTick: now, quote: quote(700), marginRequiredPaise: 100_000,
    })
    const partial = executeOptionTrade(opened.account, {
      tradeId: 't2', action: 'close-short', contract: option, lots: 1,
      positionId: 'option-position:t1', executedAtTick: now, quote: quote(600),
    })
    expect(partial.position.lots).toBe(3)
    expect(partial.position.marginReservedPaise).toBe(75_000)
    expect(partial.account.wallet.reservedCashPaise).toBe(75_000)
    expect(partial.fill.realisedPnlPaise).toBe(1_000)
  })

  it('realises a loss when closing a long below its entry premium', () => {
    const opened = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: quote(700),
    })
    const closed = executeOptionTrade(opened.account, {
      tradeId: 't2', action: 'close-long', contract: option, lots: 1,
      positionId: 'option-position:t1', executedAtTick: now, quote: quote(500),
    })
    expect(closed.fill.realisedPnlPaise).toBe(-2_000)
    expect(closed.account.optionRealisedPnlPaise).toBe(-2_000)
  })

  it('rejects stale quotes and quotes for another contract', () => {
    expect(() => executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: { ...quote(500), observedAtTick: now - 1 },
    })).toThrow(/stale/)
    expect(() => executeOptionTrade(createAccount(), {
      tradeId: 't2', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: { ...quote(500), contractId: 'OTHER' },
    })).toThrow(/does not match/)
  })

  it('rejects over-closing and wrong-side closing', () => {
    const opened = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: quote(500),
    })
    expect(() => executeOptionTrade(opened.account, {
      tradeId: 't2', action: 'close-long', contract: option, lots: 2,
      positionId: 'option-position:t1', executedAtTick: now, quote: quote(500),
    })).toThrow(/more lots/)
    expect(() => executeOptionTrade(opened.account, {
      tradeId: 't3', action: 'close-short', contract: option, lots: 1,
      positionId: 'option-position:t1', executedAtTick: now, quote: quote(500),
    })).toThrow(/Cannot close/)
  })

  it('releases short margin at expiry and records final option P&L', () => {
    const opened = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-short', contract: option, lots: 1,
      executedAtTick: now, quote: quote(600), marginRequiredPaise: 50_000,
    })
    const expiryTick = 3 * MINUTES_PER_DAY + MARKET_CLOSE
    const settled = processOptionExpiries(
      opened.account,
      [{ underlyingStockId: 1, pricePaise: 12_000 }],
      expiryTick,
    )
    expect(settled.account.wallet.reservedCashPaise).toBe(0)
    // Short call receives 6,000 premium and pays 20,000 intrinsic value.
    expect(settled.account.optionRealisedPnlPaise).toBe(-14_000)
    expect(settled.account.optionPositions[0].status).toBe('settled')
  })

  it('rejects duplicate trade IDs', () => {
    const opened = executeOptionTrade(createAccount(), {
      tradeId: 't1', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: quote(500),
    })
    expect(() => executeOptionTrade(opened.account, {
      tradeId: 't1', action: 'open-long', contract: option, lots: 1,
      executedAtTick: now, quote: quote(500),
    })).toThrow(/trade ID already exists/)
  })
})
