import { describe, expect, it } from 'vitest'
import { makeTick, tickToParts } from '../src/engine/clock'
import { createInitialGameState } from '../src/engine/state'
import {
  addOptionPosition,
  createOptionsTradingAccount,
} from '../src/engine/trading/optionsExecution'
import { createPortfolio } from '../src/engine/trading/portfolio'
import { createWallet } from '../src/engine/trading/wallet'
import {
  advanceControllerByMinutes,
  attachControllerOptionsAccount,
  createSimulationController,
  enableControllerOptions,
  placeControllerOrder,
} from '../src/engine/controller'
import { getOptionExpiryTick } from '../src/engine/options/contracts'
import type { OptionContract } from '../src/engine/options/contracts'

function contractFor(
  stockId: number,
  expiryDayIndex: number,
  strikePricePaise: number,
  optionType: 'CE' | 'PE' = 'CE',
): OptionContract {
  return {
    id: `controller-${stockId}-${expiryDayIndex}-${strikePricePaise}-${optionType}`,
    underlyingStockId: stockId,
    optionType,
    strikePricePaise,
    expiryDayIndex,
    lotSize: 1,
  }
}

describe('controller options integration', () => {
  it('keeps options disabled for stock-only controllers', () => {
    const controller = createSimulationController(createInitialGameState('options-off'))
    const next = advanceControllerByMinutes(controller, 1)
    expect(next.optionsAccount).toBeUndefined()
    expect(next.tradingAccount).toEqual(controller.tradingAccount)
  })

  it('enables an empty options account using the same wallet and portfolio', () => {
    const controller = createSimulationController(createInitialGameState('options-enable'))
    const enabled = enableControllerOptions(controller)
    expect(enabled.optionsAccount).toBeDefined()
    expect(enabled.optionsAccount?.wallet).toEqual(enabled.tradingAccount.wallet)
    expect(enabled.optionsAccount?.portfolio).toEqual(enabled.tradingAccount.portfolio)
    expect(enabled.optionsAccount?.optionPositions).toEqual([])
  })

  it('reprices an open short position and automatically reserves margin', () => {
    const game = createInitialGameState('options-mark-and-margin')
    const stock = game.stocks[0]
    const quote = game.quotes.find((item) => item.stockId === stock.id)!
    const currentPaise = Math.round(quote.price * 100)
    const expiryDayIndex = tickToParts(game.tick).dayIndex + 2
    const contract = contractFor(stock.id, expiryDayIndex, currentPaise)
    let options = createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
    options = addOptionPosition(options, {
      positionId: 'short-mark-test',
      contract,
      side: 'short',
      lots: 1,
      averageEntryPremiumPaise: 100,
      marginReservedPaise: 0,
    })
    const controller = attachControllerOptionsAccount(
      createSimulationController(game),
      options,
    )

    const next = advanceControllerByMinutes(controller, 1)
    const updated = next.optionsAccount!
    const position = updated.optionPositions.find((item) => item.positionId === 'short-mark-test')!

    expect(position.status).toBe('open')
    expect(position.marginReservedPaise).toBeGreaterThan(0)
    expect(updated.wallet.reservedCashPaise).toBeGreaterThan(0)
    expect(next.tradingAccount.wallet).toEqual(updated.wallet)
    expect(next.tradingAccount.portfolio).toEqual(updated.portfolio)
    expect(updated.lastMarginStatus).not.toBeNull()
  })

  it('settles an expiring option on the transition to 15:30 even though the next tick is closed', () => {
    const game = createInitialGameState('options-expiry-controller', {
      startTick: makeTick(2026, 1, 5, 15, 29),
    })
    const stock = game.stocks[0]
    const quote = game.quotes.find((item) => item.stockId === stock.id)!
    const spotPaise = Math.round(quote.price * 100)
    const expiryDayIndex = tickToParts(game.tick).dayIndex
    const contract = contractFor(stock.id, expiryDayIndex, Math.max(1, spotPaise - 100), 'CE')
    expect(getOptionExpiryTick(contract)).toBe(game.tick + 1)

    let options = createOptionsTradingAccount(createWallet('beginner'), createPortfolio())
    options = addOptionPosition(options, {
      positionId: 'expiry-long-test',
      contract,
      side: 'long',
      lots: 1,
      averageEntryPremiumPaise: 50,
    })
    const controller = attachControllerOptionsAccount(
      createSimulationController(game),
      options,
    )

    const next = advanceControllerByMinutes(controller, 1)
    const settled = next.optionsAccount!.optionPositions.find(
      (item) => item.positionId === 'expiry-long-test',
    )!
    expect(next.game.tick).toBe(getOptionExpiryTick(contract))
    expect(settled.status).toBe('settled')
    expect(next.optionsAccount!.optionSettlements).toHaveLength(1)
    expect(next.optionsAccount!.settledOptionPositionIds).toContain('expiry-long-test')
    expect(next.tradingAccount.wallet).toEqual(next.optionsAccount!.wallet)
  })

  it('synchronizes stock order fills into the options account wallet and portfolio', () => {
    const game = createInitialGameState('options-stock-sync')
    const controller = enableControllerOptions(createSimulationController(game))
    const stock = game.stocks[0]
    const placed = placeControllerOrder(controller, {
      stockId: stock.id,
      side: 'buy',
      type: 'market',
      quantity: 1,
    }, 'options-sync-stock-buy')
    expect(placed.optionsAccount?.orders[0].status).toBe('pending')
    expect(placed.optionsAccount?.wallet).toEqual(placed.tradingAccount.wallet)

    const next = advanceControllerByMinutes(placed, 1)
    expect(next.tradingAccount.orders[0].status).toBe('filled')
    expect(next.optionsAccount?.orders[0].status).toBe('filled')
    expect(next.optionsAccount?.wallet).toEqual(next.tradingAccount.wallet)
    expect(next.optionsAccount?.portfolio).toEqual(next.tradingAccount.portfolio)
    expect(next.optionsAccount?.portfolio.holdings[String(stock.id)].quantity).toBe(1)
  })
})

describe('controller option trade APIs', () => {
  it('opens and closes a long option using the current simulated premium', async () => {
    const { placeControllerOptionTrade } = await import('../src/engine/controller')
    const game = createInitialGameState('controller-option-long-api')
    const stock = game.stocks[0]
    const spotPaise = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(
      stock.id,
      tickToParts(game.tick).dayIndex + 2,
      spotPaise,
      'CE',
    )
    const enabled = enableControllerOptions(createSimulationController(game))
    const opened = placeControllerOptionTrade(enabled, {
      tradeId: 'controller-long-open',
      action: 'open-long',
      contract,
      lots: 1,
    })
    const positionId = 'option-position:controller-long-open'
    const position = opened.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!
    expect(position.status).toBe('open')
    expect(position.side).toBe('long')
    expect(opened.optionsAccount!.optionTradeLedger).toHaveLength(1)
    expect(opened.tradingAccount.wallet).toEqual(opened.optionsAccount!.wallet)

    const closed = placeControllerOptionTrade(opened, {
      tradeId: 'controller-long-close',
      action: 'close-long',
      contract,
      lots: 1,
      positionId,
    })
    expect(closed.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!.status).toBe('closed')
    expect(closed.optionsAccount!.optionTradeLedger).toHaveLength(2)
    expect(closed.optionsAccount!.optionTradeLedger[1].realisedPnlPaise).toBeDefined()
  })

  it('opens and closes a short option while reserving and releasing margin', async () => {
    const { placeControllerOptionTrade } = await import('../src/engine/controller')
    const game = createInitialGameState('controller-option-short-api')
    const stock = game.stocks[0]
    const spotPaise = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(
      stock.id,
      tickToParts(game.tick).dayIndex + 2,
      spotPaise,
      'PE',
    )
    const enabled = enableControllerOptions(createSimulationController(game))
    const opened = placeControllerOptionTrade(enabled, {
      tradeId: 'controller-short-open',
      action: 'open-short',
      contract,
      lots: 1,
    })
    const positionId = 'option-position:controller-short-open'
    const openedPosition = opened.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!
    expect(openedPosition.side).toBe('short')
    expect(openedPosition.marginReservedPaise).toBeGreaterThan(0)
    expect(opened.optionsAccount!.wallet.reservedCashPaise).toBeGreaterThan(0)

    const closed = placeControllerOptionTrade(opened, {
      tradeId: 'controller-short-close',
      action: 'close-short',
      contract,
      lots: 1,
      positionId,
    })
    expect(closed.optionsAccount!.optionPositions.find((item) => item.positionId === positionId)!.status).toBe('closed')
    expect(closed.optionsAccount!.wallet.reservedCashPaise).toBe(0)
    expect(closed.optionsAccount!.optionTradeLedger).toHaveLength(2)
  })

  it('rejects option trades when options have not been enabled', async () => {
    const { placeControllerOptionTrade } = await import('../src/engine/controller')
    const game = createInitialGameState('controller-option-api-disabled')
    const stock = game.stocks[0]
    const spotPaise = Math.round(game.quotes.find((item) => item.stockId === stock.id)!.price * 100)
    const contract = contractFor(stock.id, tickToParts(game.tick).dayIndex + 2, spotPaise)
    const controller = createSimulationController(game)
    expect(() => placeControllerOptionTrade(controller, {
      tradeId: 'disabled-option-trade',
      action: 'open-long',
      contract,
      lots: 1,
    })).toThrow('Options are not enabled')
  })
})
