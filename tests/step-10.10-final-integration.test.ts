import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../src/engine/state'
import { priceOptionContract } from '../src/engine/options/market'
import { addOptionPosition } from '../src/engine/trading/optionsExecution'
import {
  createSimulationController,
  enableControllerOptions,
  configureAdvancedTrading,
  getControllerRiskContext,
  placeControllerOptionOrder,
  recoverControllerOptionStrategyPlan,
  attachControllerOptionsAccount,
  type SimulationControllerState,
} from '../src/engine/controller'
import { serializeSimulationControllerState, restoreSimulationControllerState } from '../src/engine/persistence'
import { DEFAULT_RISK_CONTROL_CONFIG } from '../src/engine/trading/riskControls'
import { DEFAULT_TRANSACTION_CHARGE_CONFIG } from '../src/engine/trading/charges'
import type { OptionContract } from '../src/engine/options/contracts'
import type { OptionStrategyPlan } from '../src/engine/trading/optionsStrategyAutomation'

function makeContract(stockId: number, expiryDayIndex: number, strikePricePaise: number): OptionContract {
  return {
    id: `final-step-${stockId}-${expiryDayIndex}-${strikePricePaise}`,
    underlyingStockId: stockId,
    optionType: 'CE',
    strikePricePaise,
    expiryDayIndex,
    lotSize: 1,
  }
}

function withCash(state: ReturnType<typeof enableControllerOptions>): SimulationControllerState {
  const account = state.optionsAccount!
  const wallet = { ...account.wallet, cashBalancePaise: 100_000_000_000, reservedCashPaise: 0 }
  const nextAccount = { ...account, wallet }
  return { ...state, optionsAccount: nextAccount, tradingAccount: nextAccount }
}

describe('Step 10.10 final integration safeguards', () => {
  it('includes marked long option value in equity and gross exposure', () => {
    const game = createInitialGameState('final-risk-options', { stockCount: 2 })
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((quote) => quote.stockId === stock.id)!.price * 100)
    const contract = makeContract(stock.id, 20, spot)
    let controller = withCash(enableControllerOptions(createSimulationController(game)))
    controller = attachControllerOptionsAccount(controller, addOptionPosition(controller.optionsAccount!, {
      positionId: 'risk-long',
      contract,
      side: 'long',
      lots: 10,
      averageEntryPremiumPaise: 100,
    }))
    const context = getControllerRiskContext(controller, 0)
    expect(context.equityPaise).toBeGreaterThan(controller.tradingAccount.wallet.cashBalancePaise)
    expect(context.currentExposurePaise).toBeGreaterThan(0)
  })

  it('reserves estimated transaction charges for option BUY limit orders', () => {
    const game = createInitialGameState('final-option-fee-reserve', { stockCount: 2 })
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((quote) => quote.stockId === stock.id)!.price * 100)
    const expiryDayIndex = 20
    const contract = makeContract(stock.id, expiryDayIndex, spot)
    let controller = withCash(enableControllerOptions(createSimulationController(game)))
    controller = configureAdvancedTrading(controller, {
      chargeConfig: { ...DEFAULT_TRANSACTION_CHARGE_CONFIG, enabled: true },
      riskConfig: { ...DEFAULT_RISK_CONTROL_CONFIG, enabled: false },
    })
    const quote = priceOptionContract(contract, {
      underlyingPricePaise: spot,
      annualizedVolatility: stock.annualVol,
      riskFreeRate: 0.06,
    }, game.tick)
    const limit = Math.max(5, quote.askPricePaise ?? quote.midPricePaise) + 100
    const orderId = 'fee-reserve-option-buy'
    const before = controller.optionsAccount!.wallet.reservedCashPaise
    controller = placeControllerOptionOrder(controller, {
      orderId,
      side: 'buy',
      contract,
      lots: 2,
      limitPricePaise: limit,
    })
    const reserved = controller.reservedOptionCashByOrder?.[orderId] ?? 0
    expect(reserved).toBeGreaterThan(2 * contract.lotSize * limit)
    expect(controller.optionsAccount!.wallet.reservedCashPaise).toBeGreaterThan(before)
    expect(() => configureAdvancedTrading(controller, {
      chargeConfig: { ...DEFAULT_TRANSACTION_CHARGE_CONFIG, enabled: false },
    })).toThrow(/Cancel pending or partially-filled stock and option orders/)
  })

  it('cancels remaining strategy orders and unwinds filled long exposure', () => {
    const game = createInitialGameState('final-option-strategy-recovery', { stockCount: 2 })
    const stock = game.stocks[0]
    const spot = Math.round(game.quotes.find((quote) => quote.stockId === stock.id)!.price * 100)
    const contract = makeContract(stock.id, 20, spot)
    let controller = withCash(enableControllerOptions(createSimulationController(game)))
    controller = attachControllerOptionsAccount(controller, addOptionPosition(controller.optionsAccount!, {
      positionId: 'strategy-recovery-position',
      contract,
      side: 'long',
      lots: 2,
      averageEntryPremiumPaise: 100,
    }))
    const pendingContract: OptionContract = { ...contract, id: `${contract.id}-pending`, optionType: 'PE' }
    controller = placeControllerOptionOrder(controller, {
      orderId: 'pending-recovery-leg',
      side: 'buy',
      contract: pendingContract,
      lots: 1,
      limitPricePaise: 500,
    })
    const plan: OptionStrategyPlan = {
      id: 'recovery-plan',
      name: 'Recovery test',
      createdAt: game.tick,
      updatedAt: game.tick,
      status: 'partially-filled',
      legs: [{
        id: 'long-leg',
        contract,
        side: 'buy',
        lots: 2,
        limitPricePaise: 500,
        positionId: 'strategy-recovery-position',
        filledLots: 2,
        status: 'partially-filled',
      }, {
        id: 'unfilled-leg',
        contract: pendingContract,
        side: 'buy',
        lots: 1,
        limitPricePaise: 500,
        orderId: 'pending-recovery-leg',
        filledLots: 0,
        status: 'pending',
      }],
    }
    const advanced = controller.advancedTrading!
    controller = {
      ...controller,
      advancedTrading: { ...advanced, optionStrategyPlans: [...advanced.optionStrategyPlans, plan] },
    }
    const cancelled = recoverControllerOptionStrategyPlan(controller, plan.id, 'cancel')
    expect(cancelled.optionOrders?.find((item) => item.id === 'pending-recovery-leg')?.status).toBe('cancelled')
    expect(cancelled.advancedTrading!.optionStrategyPlans.find((item) => item.id === plan.id)?.status).toBe('recovery-required')
    const recovered = recoverControllerOptionStrategyPlan(cancelled, plan.id, 'unwind')
    const updatedPlan = recovered.advancedTrading!.optionStrategyPlans.find((item) => item.id === plan.id)!
    const updatedPosition = recovered.optionsAccount!.optionPositions.find((item) => item.positionId === 'strategy-recovery-position')!
    expect(updatedPlan.status).toBe('closed')
    expect(updatedPlan.recoveredLotsByLeg?.['long-leg']).toBe(2)
    expect(updatedPosition.status).toBe('closed')
    const restored = restoreSimulationControllerState(serializeSimulationControllerState(recovered))
    const restoredPlan = restored.advancedTrading!.optionStrategyPlans.find((item) => item.id === plan.id)!
    expect(restoredPlan.status).toBe('closed')
    expect(restoredPlan.recoveredLotsByLeg?.['long-leg']).toBe(2)
  })
})
