import { describe, expect, it } from 'vitest'
import {
  advanceControllerByMinutes,
  createSimulationController,
  enableControllerOptions,
} from '../src/engine/controller'
import { createInitialGameState } from '../src/engine/state'
import {
  assertValidSimulationControllerState,
  restoreSimulationControllerState,
  serializeSimulationControllerState,
} from '../src/engine/persistence'

describe('controller integrity and snapshots', () => {
  it('validates a new stock-only controller', () => {
    const controller = createSimulationController(createInitialGameState('snapshot-stock'))
    expect(() => assertValidSimulationControllerState(controller)).not.toThrow()
  })

  it('round-trips a stock-only controller through JSON', () => {
    const controller = advanceControllerByMinutes(
      createSimulationController(createInitialGameState('snapshot-roundtrip')),
      12,
    )
    const restored = restoreSimulationControllerState(
      serializeSimulationControllerState(controller),
    )
    expect(restored).toEqual(controller)
  })


  it('adds the economic subsystem when restoring a legacy snapshot', () => {
    const current = createInitialGameState('snapshot-legacy-economic', { stockCount: 30 })
    const legacyGame = { ...current, economic: undefined }
    const controller = createSimulationController(legacyGame)
    const restored = restoreSimulationControllerState(serializeSimulationControllerState(controller))
    expect(restored.game.economic?.companies).toHaveLength(30)
    expect(restored.game.economic?.settings.mode).toBe('classic')
    expect(restored.game.stocks).toEqual(current.stocks)
  })

  it('round-trips a controller with options enabled', () => {
    const controller = enableControllerOptions(
      createSimulationController(createInitialGameState('snapshot-options')),
    )
    const restored = restoreSimulationControllerState(
      serializeSimulationControllerState(controller),
    )
    expect(restored).toEqual(controller)
    expect(restored.optionsAccount?.wallet).toEqual(restored.tradingAccount.wallet)
    expect(restored.optionsAccount?.portfolio).toEqual(restored.tradingAccount.portfolio)
  })

  it('continues deterministically after restoring a snapshot', () => {
    const initial = createSimulationController(createInitialGameState('snapshot-replay'))
    const checkpoint = advanceControllerByMinutes(initial, 20)
    const restored = restoreSimulationControllerState(
      serializeSimulationControllerState(checkpoint),
    )

    expect(advanceControllerByMinutes(checkpoint, 40)).toEqual(
      advanceControllerByMinutes(restored, 40),
    )
  })

  it('rejects a controller whose stock and options wallets diverge', () => {
    const controller = enableControllerOptions(
      createSimulationController(createInitialGameState('snapshot-wallet-mismatch')),
    )
    const invalid = {
      ...controller,
      optionsAccount: {
        ...controller.optionsAccount!,
        wallet: { ...controller.optionsAccount!.wallet, cashBalancePaise: 1 },
      },
    }
    expect(() => assertValidSimulationControllerState(invalid)).toThrow(/share the same wallet/)
  })

  it('rejects history for unknown stocks and candles beyond the saved tick', () => {
    const controller = advanceControllerByMinutes(
      createSimulationController(createInitialGameState('snapshot-history-validation')),
      3,
    )
    const unknownStock = {
      ...controller,
      history: { ...controller.history, '999999': [] },
    }
    expect(() => assertValidSimulationControllerState(unknownStock)).toThrow(/unknown stock/)

    const stockId = String(controller.game.stocks[0].id)
    const futureCandle = {
      stockId: controller.game.stocks[0].id,
      interval: '1m' as const,
      startTick: controller.game.tick + 1,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      volume: 1,
    }
    const futureHistory = {
      ...controller,
      history: { ...controller.history, [stockId]: [futureCandle] },
    }
    expect(() => assertValidSimulationControllerState(futureHistory)).toThrow(/candle history/)
  })

  it('rejects a filled stock order without a matching ledger fill', () => {
    const controller = createSimulationController(createInitialGameState('snapshot-order-ledger'))
    const invalid = {
      ...controller,
      tradingAccount: {
        ...controller.tradingAccount,
        orders: [{
          id: 'filled-order',
          stockId: controller.game.stocks[0].id,
          side: 'buy' as const,
          type: 'market' as const,
          quantity: 1,
          createdAt: controller.game.tick,
          status: 'filled' as const,
          filledAt: controller.game.tick,
          fillPricePaise: 10000,
        }],
      },
    }
    expect(() => assertValidSimulationControllerState(invalid)).toThrow(/no ledger fill/)
  })

  it('rejects duplicate option trade IDs in a saved options account', () => {
    const controller = enableControllerOptions(
      createSimulationController(createInitialGameState('snapshot-option-ledger')),
    )
    const duplicateFill = {
      tradeId: 'duplicate-trade',
      positionId: 'position-1',
      contractId: 'contract-1',
      action: 'open-long' as const,
      lots: 1,
      quantity: 25,
      premiumPaise: 100,
      notionalPaise: 2500,
      executedAtTick: controller.game.tick,
      realisedPnlPaise: 0,
    }
    const invalid = {
      ...controller,
      optionsAccount: {
        ...controller.optionsAccount!,
        optionTradeLedger: [duplicateFill, duplicateFill],
      },
    }
    expect(() => assertValidSimulationControllerState(invalid)).toThrow(/duplicate fill/)
  })

  it('rejects unsupported and malformed snapshots', () => {
    expect(() => restoreSimulationControllerState('{')).toThrow(/valid JSON/)
    expect(() => restoreSimulationControllerState('{"snapshotVersion":99}')).toThrow(/Unsupported/)
  })
})


