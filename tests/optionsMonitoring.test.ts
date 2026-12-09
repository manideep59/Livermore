import { describe, expect, it } from 'vitest'
import { makeTick } from '../src/engine/clock'
import type { OptionContract } from '../src/engine/options/contracts'
import { createOptionsTradingAccount, addOptionPosition } from '../src/engine/trading/optionsExecution'
import { monitorOptionsMargin } from '../src/engine/trading/optionsMonitoring'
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

describe('continuous options margin monitoring', () => {
  it('reports a healthy empty portfolio without changing the account', () => {
    const account = emptyAccount()
    const report = monitorOptionsMargin(account, [], [], atTick)
    expect(report.status).toBe('healthy')
    expect(report.requiredMarginPaise).toBe(0)
    expect(report.positions).toHaveLength(0)
    expect(report.squareOffRequired).toBe(false)
  })

  it('reports a margin call when reserved margin is below the current requirement', () => {
    const report = monitorOptionsMargin(shortAccount(), marks, markets, atTick)
    expect(report.requiredMarginPaise).toBeGreaterThan(0)
    expect(report.marginShortfallPaise).toBe(report.requiredMarginPaise)
    expect(report.status).toBe('margin-call')
    expect(report.squareOffRequired).toBe(false)
  })

  it('recommends square-off when the wallet cannot cover a margin shortfall', () => {
    const account = shortAccount()
    const lowCashAccount = {
      ...account,
      wallet: { ...account.wallet, cashBalancePaise: 1_000 },
    }
    const report = monitorOptionsMargin(lowCashAccount, marks, markets, atTick)
    expect(report.status).toBe('square-off-required')
    expect(report.squareOffRequired).toBe(true)
    expect(report.cashAfterMarginTopUpPaise).toBeLessThan(0)
  })

  it('warns when available cash buffer is below the configured threshold', () => {
    const base = shortAccount()
    const first = monitorOptionsMargin(base, marks, markets, atTick)
    const funded = revalueOptionsMargin(base, marks, markets, atTick)
    const warningCash = Math.ceil(first.requiredMarginPaise * 0.1)
    const account = {
      ...funded.account,
      wallet: {
        ...funded.account.wallet,
        cashBalancePaise: funded.account.wallet.reservedCashPaise + warningCash,
      },
    }
    const report = monitorOptionsMargin(account, marks, markets, atTick)
    expect(report.marginShortfallPaise).toBe(0)
    expect(report.status).toBe('warning')
  })

  it('reports per-position market value and risk exposure', () => {
    const report = monitorOptionsMargin(shortAccount(), marks, markets, atTick)
    expect(report.positions).toHaveLength(1)
    expect(report.positions[0].positionId).toBe('short-1')
    expect(report.positions[0].marketValuePaise).toBe(6_000)
    expect(report.positions[0].worstScenarioLossPaise).toBeGreaterThanOrEqual(0)
  })

  it('does not mutate the account or wallet', () => {
    const account = shortAccount()
    const originalWallet = { ...account.wallet }
    monitorOptionsMargin(account, marks, markets, atTick)
    expect(account.wallet).toEqual(originalWallet)
    expect(account.optionPositions[0].marginReservedPaise).toBe(0)
  })

  it('rejects missing marks for open positions', () => {
    expect(() => monitorOptionsMargin(shortAccount(), [], markets, atTick)).toThrow(/Missing option mark/)
  })

  it('rejects duplicate marks', () => {
    expect(() => monitorOptionsMargin(shortAccount(), [
      ...marks, { positionId: 'short-1', markPremiumPaise: 610 },
    ], markets, atTick)).toThrow(/Duplicate mark/)
  })

  it('rejects invalid warning buffer configuration', () => {
    expect(() => monitorOptionsMargin(emptyAccount(), [], [], atTick, undefined, {
      warningBufferRate: -0.1,
    })).toThrow(/Warning buffer rate/)
  })
})
