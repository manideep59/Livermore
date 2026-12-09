import { describe, expect, it } from 'vitest'
import { makeTick } from '../src/engine/clock'
import type { OptionContract } from '../src/engine/options/contracts'
import { createOptionsTradingAccount, addOptionPosition } from '../src/engine/trading/optionsExecution'
import { revalueOptionsMargin } from '../src/engine/trading/optionsMargin'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { createWallet } from '../src/engine/trading/wallet'

const atTick = makeTick(2026, 1, 5, 10, 0)
const contract: OptionContract = {
  id: 'STK1-EXP3-K10000-CE',
  underlyingStockId: 1,
  optionType: 'CE',
  strikePricePaise: 10_000,
  expiryDayIndex: 3,
  lotSize: 10,
}
const markets = [{ underlyingStockId: 1, spotPricePaise: 11_000, annualVolatility: 0.25 }]

function account() {
  return createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
}
function shortAccount() {
  return addOptionPosition(account(), {
    positionId: 'short-1', contract, side: 'short', lots: 1,
    averageEntryPremiumPaise: 600, marginReservedPaise: 0,
  })
}

describe('options margin wallet integration', () => {
  it('reserves calculated margin for open short positions', () => {
    const result = revalueOptionsMargin(shortAccount(), [{ positionId: 'short-1', markPremiumPaise: 600 }], markets, atTick)
    expect(result.marginRequiredPaise).toBeGreaterThan(0)
    expect(result.account.wallet.reservedCashPaise).toBe(result.marginRequiredPaise)
    expect(result.account.optionPositions[0].marginReservedPaise).toBe(result.marginRequiredPaise)
  })

  it('releases excess reserved margin when risk requirement falls', () => {
    const first = revalueOptionsMargin(shortAccount(), [{ positionId: 'short-1', markPremiumPaise: 600 }], markets, atTick)
    const second = revalueOptionsMargin(first.account, [{ positionId: 'short-1', markPremiumPaise: 600 }], markets, atTick, {
      scenarios: [{ id: 'flat', underlyingShock: 0, volatilityShock: 0 }],
      shortOptionMinimumRate: 0, concentrationRate: 0, exposureRate: 0,
      minimumShortPositionMarginPaise: 0,
    })
    expect(second.marginRequiredPaise).toBeLessThan(first.marginRequiredPaise)
    expect(second.account.wallet.reservedCashPaise).toBe(second.marginRequiredPaise)
  })

  it('does not reserve option margin for a long-only portfolio', () => {
    const long = addOptionPosition(account(), {
      positionId: 'long-1', contract, side: 'long', lots: 1,
      averageEntryPremiumPaise: 600, marginReservedPaise: 0,
    })
    const result = revalueOptionsMargin(long, [{ positionId: 'long-1', markPremiumPaise: 600 }], markets, atTick)
    expect(result.marginRequiredPaise).toBe(0)
    expect(result.account.wallet.reservedCashPaise).toBe(0)
  })

  it('allocates total margin across multiple short positions', () => {
    const secondContract = { ...contract, id: 'STK1-EXP3-K11000-PE', optionType: 'PE' as const, strikePricePaise: 11_000 }
    const withTwo = addOptionPosition(shortAccount(), {
      positionId: 'short-2', contract: secondContract, side: 'short', lots: 2,
      averageEntryPremiumPaise: 500, marginReservedPaise: 0,
    })
    const result = revalueOptionsMargin(withTwo, [
      { positionId: 'short-1', markPremiumPaise: 600 },
      { positionId: 'short-2', markPremiumPaise: 500 },
    ], markets, atTick)
    const allocated = result.account.optionPositions.reduce((sum, p) => sum + (p.marginReservedPaise ?? 0), 0)
    expect(allocated).toBe(result.marginRequiredPaise)
  })

  it('rejects a missing mark for an open position', () => {
    expect(() => revalueOptionsMargin(shortAccount(), [], markets, atTick)).toThrow(/Missing option mark/)
  })

  it('rejects duplicate marks', () => {
    expect(() => revalueOptionsMargin(shortAccount(), [
      { positionId: 'short-1', markPremiumPaise: 600 },
      { positionId: 'short-1', markPremiumPaise: 610 },
    ], markets, atTick)).toThrow(/Duplicate mark/)
  })

  it('does not mutate the original account', () => {
    const original = shortAccount()
    const result = revalueOptionsMargin(original, [{ positionId: 'short-1', markPremiumPaise: 600 }], markets, atTick)
    expect(original.wallet.reservedCashPaise).toBe(0)
    expect(result.account.wallet.reservedCashPaise).toBeGreaterThan(0)
  })
})
