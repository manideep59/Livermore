import { afterEach, describe, expect, it } from 'vitest'
import { useSimulationStore } from '../src/features/simulation/simulationStore'

afterEach(() => {
  useSimulationStore.setState({ controller: null, initialized: false })
})

describe('trading terminal store actions', () => {
  it('submits an order through the controller and preserves pending status until execution', () => {
    const store = useSimulationStore.getState()
    store.initialize('terminal-test')
    const controller = useSimulationStore.getState().controller
    expect(controller).not.toBeNull()
    const stock = controller!.game.stocks[0]

    const orderId = useSimulationStore.getState().placeOrder({
      stockId: stock.id,
      side: 'buy',
      type: 'market',
      quantity: 1,
    })

    const order = useSimulationStore.getState().controller!.tradingAccount.orders.find((item) => item.id === orderId)
    expect(order?.status).toBe('pending')
    expect(useSimulationStore.getState().controller!.tradingAccount.ledger).toHaveLength(0)
  })

  it('cancels a pending order through the controller and releases its reservation', () => {
    useSimulationStore.getState().initialize('terminal-cancel-test')
    const controller = useSimulationStore.getState().controller!
    const stock = controller.game.stocks[0]
    const orderId = useSimulationStore.getState().placeOrder({
      stockId: stock.id,
      side: 'buy',
      type: 'limit',
      quantity: 2,
      limitPricePaise: Math.round(controller.game.quotes[0].price * 100 * 0.5),
    })
    expect(useSimulationStore.getState().controller!.tradingAccount.wallet.reservedCashPaise).toBeGreaterThan(0)
    useSimulationStore.getState().cancelOrder(orderId)
    const updated = useSimulationStore.getState().controller!
    expect(updated.tradingAccount.orders.find((item) => item.id === orderId)?.status).toBe('cancelled')
    expect(updated.tradingAccount.wallet.reservedCashPaise).toBe(0)
  })
})
