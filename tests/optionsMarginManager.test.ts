import { describe, expect, it } from 'vitest'
import { makeTick } from '../src/engine/clock'
import type { OptionContract } from '../src/engine/options/contracts'
import { addOptionPosition, createOptionsTradingAccount } from '../src/engine/trading/optionsExecution'
import { manageOptionsMargin } from '../src/engine/trading/optionsMarginManager'
import { revalueOptionsMargin } from '../src/engine/trading/optionsMargin'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { createWallet } from '../src/engine/trading/wallet'

const atTick = makeTick(2026, 1, 5, 10, 0)
const contract: OptionContract = {
  id: 'STK1-EXP3-K10000-CE', underlyingStockId: 1, optionType: 'CE',
  strikePricePaise: 10_000, expiryDayIndex: 3, lotSize: 10,
}
const markets = [{ underlyingStockId: 1, spotPricePaise: 11_000, annualVolatility: 0.25 }]
const marks = [{ positionId: 'short-1', markPremiumPaise: 600 }]

function emptyAccount() {
  return createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
}
function shortAccount() {
  return addOptionPosition(emptyAccount(), {
    positionId: 'short-1', contract, side: 'short', lots: 1,
    averageEntryPremiumPaise: 600, marginReservedPaise: 0,
  })
}

describe('automatic options margin management', () => {
  it('reserves the full short-option margin requirement when cash is sufficient', () => {
    const account = shortAccount()
    const result = manageOptionsMargin(account, marks, markets, atTick)
    expect(result.amountReservedPaise).toBe(result.requiredMarginPaise)
    expect(result.shortfallPaise).toBe(0)
    expect(result.status).toBe('healthy')
    expect(result.account.wallet.reservedCashPaise).toBe(result.requiredMarginPaise)
    expect(result.account.optionPositions[0].marginReservedPaise).toBe(result.requiredMarginPaise)
    expect(result.events.some((event) => event.type === 'margin-reserved')).toBe(true)
  })

  it('reserves only available cash and records a margin call when partially funded', () => {
    const base = shortAccount()
    const probe = manageOptionsMargin(base, marks, markets, atTick)
    const available = Math.floor(probe.requiredMarginPaise / 2)
    const lowCash = {
      ...base,
      wallet: { ...base.wallet, cashBalancePaise: available },
    }
    const result = manageOptionsMargin(lowCash, marks, markets, atTick)
    expect(result.amountReservedPaise).toBe(available)
    expect(result.shortfallPaise).toBe(probe.requiredMarginPaise - available)
    expect(result.status).toBe('margin-call')
    expect(result.events.some((event) => event.type === 'margin-partially-funded')).toBe(true)
    expect(result.events.some((event) => event.type === 'margin-call')).toBe(true)
  })

  it('marks square-off required when all available cash is insufficient', () => {
    const account = {
      ...shortAccount(),
      wallet: { ...shortAccount().wallet, cashBalancePaise: 1 },
    }
    const result = manageOptionsMargin(account, marks, markets, atTick)
    expect(result.status).toBe('square-off-required')
    expect(result.shortfallPaise).toBeGreaterThan(0)
    expect(result.events.some((event) => event.type === 'square-off-required')).toBe(true)
  })

  it('releases excess option margin when the requirement falls', () => {
    const base = shortAccount()
    const funded = revalueOptionsMargin(base, marks, markets, atTick)
    const overfunded = {
      ...funded.account,
      wallet: { ...funded.account.wallet, reservedCashPaise: funded.account.wallet.reservedCashPaise + 5_000 },
      optionPositions: funded.account.optionPositions.map((position) => ({
        ...position,
        marginReservedPaise: (position.marginReservedPaise ?? 0) + 5_000,
      })),
    }
    const result = manageOptionsMargin(overfunded, marks, markets, atTick)
    expect(result.amountReleasedPaise).toBe(5_000)
    expect(result.reservedMarginPaise).toBe(result.requiredMarginPaise)
    expect(result.account.wallet.reservedCashPaise).toBe(funded.account.wallet.reservedCashPaise)
    expect(result.events.some((event) => event.type === 'margin-released')).toBe(true)
  })

  it('does not reserve option margin for a long-only account', () => {
    const account = addOptionPosition(emptyAccount(), {
      positionId: 'long-1', contract, side: 'long', lots: 1,
      averageEntryPremiumPaise: 600, marginReservedPaise: 0,
    })
    const result = manageOptionsMargin(account, [{ positionId: 'long-1', markPremiumPaise: 600 }], markets, atTick)
    expect(result.requiredMarginPaise).toBe(0)
    expect(result.amountReservedPaise).toBe(0)
    expect(result.account.wallet.reservedCashPaise).toBe(0)
  })

  it('does not mutate the original account', () => {
    const account = shortAccount()
    const originalWallet = { ...account.wallet }
    const originalPosition = { ...account.optionPositions[0] }
    manageOptionsMargin(account, marks, markets, atTick)
    expect(account.wallet).toEqual(originalWallet)
    expect(account.optionPositions[0]).toEqual(originalPosition)
  })

  it('does not duplicate events when called again with unchanged funded state', () => {
    const first = manageOptionsMargin(shortAccount(), marks, markets, atTick)
    const second = manageOptionsMargin(first.account, marks, markets, atTick)
    expect(second.events).toHaveLength(0)
    expect(second.account.marginEvents).toHaveLength(first.account.marginEvents.length)
    expect(second.amountReservedPaise).toBe(0)
  })

  it('records a restoration event after a prior margin call is funded', () => {
    const base = shortAccount()
    const required = manageOptionsMargin(base, marks, markets, atTick).requiredMarginPaise
    const lowCash = { ...base, wallet: { ...base.wallet, cashBalancePaise: 1 } }
    const called = manageOptionsMargin(lowCash, marks, markets, atTick)
    const toppedUp = {
      ...called.account,
      wallet: { ...called.account.wallet, cashBalancePaise: required + 1 },
    }
    const restored = manageOptionsMargin(toppedUp, marks, markets, atTick + 1)
    expect(restored.shortfallPaise).toBe(0)
    expect(restored.events.some((event) => event.type === 'margin-restored')).toBe(true)
  })

  it('rejects invalid ticks', () => {
    expect(() => manageOptionsMargin(shortAccount(), marks, markets, Number.NaN)).toThrow(/tick/)
  })

  it('retains existing margin event history', () => {
    const first = manageOptionsMargin(shortAccount(), marks, markets, atTick)
    const second = manageOptionsMargin(first.account, marks, markets, atTick + 1)
    expect(second.account.marginEvents.length).toBeGreaterThanOrEqual(first.account.marginEvents.length)
  })
})
