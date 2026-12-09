import { describe, expect, it } from 'vitest'
import { MINUTES_PER_DAY, MARKET_CLOSE } from '../src/engine/clock'
import type { OptionContract } from '../src/engine/options/contracts'
import { createPortfolio, applyTradeFill } from '../src/engine/trading/portfolio'
import { createWallet } from '../src/engine/trading/wallet'
import {
  addOptionPosition,
  createOptionsTradingAccount,
  processOptionExpiries,
} from '../src/engine/trading/optionsExecution'

const expiryDayIndex = 3
const expiryTick = expiryDayIndex * MINUTES_PER_DAY + MARKET_CLOSE

function contract(optionType: 'CE' | 'PE' = 'CE'): OptionContract {
  return {
    id: `STK1-EXP${expiryDayIndex}-K10000-${optionType}`,
    underlyingStockId: 1,
    optionType,
    strikePricePaise: 10_000,
    expiryDayIndex,
    lotSize: 10,
  }
}

function account(style: 'cash' | 'physical' = 'cash') {
  return createOptionsTradingAccount(
    createWallet('beginner'),
    createPortfolio(),
    style,
  )
}

describe('option expiry account integration', () => {
  it('does not settle before the expiry close', () => {
    const initial = addOptionPosition(account(), {
      positionId: 'p1', contract: contract(), side: 'long', lots: 1,
    })
    const result = processOptionExpiries(initial, [{ underlyingStockId: 1, pricePaise: 12_000 }], expiryTick - 1)
    expect(result.settlements).toHaveLength(0)
    expect(result.account).toBe(initial)
  })

  it('credits cash for an in-the-money long call', () => {
    const initial = addOptionPosition(account(), {
      positionId: 'p1', contract: contract(), side: 'long', lots: 2,
    })
    const result = processOptionExpiries(initial, [{ underlyingStockId: 1, pricePaise: 12_000 }], expiryTick)
    expect(result.settlements).toHaveLength(1)
    expect(result.account.wallet.cashBalancePaise).toBe(10_040_000)
    expect(result.account.optionPositions[0].status).toBe('settled')
  })

  it('debits cash for an in-the-money short put', () => {
    const initial = addOptionPosition(account(), {
      positionId: 'p1', contract: contract('PE'), side: 'short', lots: 1,
    })
    const result = processOptionExpiries(initial, [{ underlyingStockId: 1, pricePaise: 8_000 }], expiryTick)
    expect(result.account.wallet.cashBalancePaise).toBe(9_980_000)
  })

  it('adds underlying shares and debits strike cash for a physical long call', () => {
    const initial = addOptionPosition(account('physical'), {
      positionId: 'p1', contract: contract(), side: 'long', lots: 1,
    })
    const result = processOptionExpiries(initial, [{ underlyingStockId: 1, pricePaise: 12_000 }], expiryTick)
    expect(result.account.portfolio.holdings['1']).toEqual({
      stockId: 1, quantity: 10, totalCostPaise: 100_000,
    })
    expect(result.account.wallet.cashBalancePaise).toBe(9_900_000)
  })

  it('delivers shares and credits strike cash for a physical long put', () => {
    let portfolio = createPortfolio()
    portfolio = applyTradeFill(portfolio, {
      orderId: 'seed-buy', stockId: 1, side: 'buy', quantity: 10,
      pricePaise: 9_000, notionalPaise: 90_000, executedAt: 1,
    })
    const initial = createOptionsTradingAccount(createWallet('beginner'), portfolio, 'physical')
    const withPosition = addOptionPosition(initial, {
      positionId: 'p1', contract: contract('PE'), side: 'long', lots: 1,
    })
    const result = processOptionExpiries(withPosition, [{ underlyingStockId: 1, pricePaise: 8_000 }], expiryTick)
    expect(result.account.portfolio.holdings['1']).toBeUndefined()
    expect(result.account.portfolio.realisedPnlPaise).toBe(10_000)
    expect(result.account.wallet.cashBalancePaise).toBe(10_100_000)
  })

  it('does not settle an expired position twice', () => {
    const initial = addOptionPosition(account(), {
      positionId: 'p1', contract: contract(), side: 'long', lots: 1,
    })
    const first = processOptionExpiries(initial, [{ underlyingStockId: 1, pricePaise: 12_000 }], expiryTick)
    const second = processOptionExpiries(first.account, [{ underlyingStockId: 1, pricePaise: 12_000 }], expiryTick + 1)
    expect(first.settlements).toHaveLength(1)
    expect(second.settlements).toHaveLength(0)
    expect(second.account.wallet.cashBalancePaise).toBe(first.account.wallet.cashBalancePaise)
    expect(second.account.optionSettlements).toHaveLength(1)
  })

  it('requires a settlement price for every expired underlying', () => {
    const initial = addOptionPosition(account(), {
      positionId: 'p1', contract: contract(), side: 'long', lots: 1,
    })
    expect(() => processOptionExpiries(initial, [], expiryTick)).toThrow(/Missing expiry price/)
  })

  it('rejects settlement when available cash cannot cover a debit', () => {
    const lowCash = {
      ...account(),
      wallet: { ...createWallet('beginner'), cashBalancePaise: 1_000 },
    }
    const initial = addOptionPosition(lowCash, {
      positionId: 'p1', contract: contract('PE'), side: 'short', lots: 1,
    })
    expect(() => processOptionExpiries(initial, [{ underlyingStockId: 1, pricePaise: 8_000 }], expiryTick)).toThrow(/Insufficient available cash/)
    expect(initial.optionPositions[0].status).toBe('open')
  })

  it('rejects duplicate position IDs', () => {
    const first = addOptionPosition(account(), {
      positionId: 'p1', contract: contract(), side: 'long', lots: 1,
    })
    expect(() => addOptionPosition(first, {
      positionId: 'p1', contract: contract(), side: 'short', lots: 1,
    })).toThrow(/already exists/)
  })
})
