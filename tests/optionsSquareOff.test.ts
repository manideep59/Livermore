import { describe, expect, it } from 'vitest'
import { makeTick } from '../src/engine/clock'
import type { OptionContract } from '../src/engine/options/contracts'
import { createOptionsTradingAccount, addOptionPosition } from '../src/engine/trading/optionsExecution'
import { createWallet } from '../src/engine/trading/wallet'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { processOptionsForcedSquareOff } from '../src/engine/trading/optionsSquareOff'

const atTick = makeTick(2026, 1, 5, 9, 15)
const contract: OptionContract = {
  id: 'STK1-EXP10-K100000-CE',
  underlyingStockId: 1,
  optionType: 'CE',
  strikePricePaise: 10_000_000,
  expiryDayIndex: 10,
  lotSize: 50,
}
const markets = [{ underlyingStockId: 1, spotPricePaise: 10_000_000, annualVolatility: 0.3, riskFreeRate: 0.06 }]

describe('options forced square-off', () => {
  it('does nothing for an account with no short option positions', () => {
    const account = createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
    const result = processOptionsForcedSquareOff(account, [], [], atTick)
    expect(result.positionsClosed).toBe(0)
    expect(result.events).toHaveLength(0)
    expect(result.squareOffComplete).toBe(true)
    expect(result.remainingShortfallPaise).toBe(0)
  })

  it('closes a risk-contributing short position when reserved collateral is insufficient', () => {
    const baseWallet = createWallet('beginner')
    const wallet = { ...baseWallet, cashBalancePaise: 510_000, reservedCashPaise: 510_000 }
    let account = createOptionsTradingAccount(wallet, createPortfolio())
    account = addOptionPosition(account, {
      positionId: 'short-call-1',
      contract,
      side: 'short',
      lots: 1,
      averageEntryPremiumPaise: 10_000,
      marginReservedPaise: 510_000,
    })

    const result = processOptionsForcedSquareOff(
      account,
      [{ positionId: 'short-call-1', markPremiumPaise: 10_000, askPricePaise: 10_100 }],
      markets,
      atTick,
    )

    expect(result.positionsClosed).toBe(1)
    expect(result.events[0]?.positionId).toBe('short-call-1')
    expect(result.events[0]?.premiumPaise).toBe(10_100)
    expect(result.account.optionPositions[0]?.status).toBe('closed')
    expect(result.account.optionTradeLedger.some((fill) => fill.action === 'close-short')).toBe(true)
    expect(result.squareOffComplete).toBe(true)
    expect(result.remainingShortfallPaise).toBe(0)
  })

  it('rejects an invalid per-pass liquidation limit', () => {
    const account = createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
    expect(() => processOptionsForcedSquareOff(account, [], [], atTick, 'test', undefined, { maxPositionsPerPass: 0 }))
      .toThrow('Maximum positions per square-off pass must be a positive safe integer')
  })
})
