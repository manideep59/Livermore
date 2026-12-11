import { useState } from 'react'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import type { StrategyDefinition } from '../../engine/trading/strategy'

function moneyPaise(value: number): string {
  return `₹${(value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function AdvancedTradingPanel({ stockId }: { stockId: number }) {
  const controller = useSimulationStore((state) => state.controller)
  const addStrategy = useSimulationStore((state) => state.addStrategy)
  const setStrategyEnabled = useSimulationStore((state) => state.setStrategyEnabled)
  const configureRiskControls = useSimulationStore((state) => state.configureRiskControls)
  const configureTransactionCharges = useSimulationStore((state) => state.configureTransactionCharges)
  const [name, setName] = useState('RSI pullback')
  const [quantity, setQuantity] = useState('1')
  const [rsiThreshold, setRsiThreshold] = useState('30')
  const [error, setError] = useState('')
  const advanced = controller?.advancedTrading
  if (!controller || !advanced) return null

  const createStrategy = () => {
    setError('')
    try {
      const qty = Number(quantity)
      const threshold = Number(rsiThreshold)
      if (!name.trim()) throw new Error('Enter a strategy name.')
      if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Quantity must be a positive whole number.')
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) throw new Error('RSI threshold must be between 0 and 100.')
      const strategy: StrategyDefinition = {
        id: `STR-${controller.game.tick}-${advanced.strategies.length + 1}`,
        name: name.trim(),
        stockId,
        enabled: false,
        createdAt: controller.game.tick,
        conditions: [{ join: 'and', conditions: [{ metric: 'rsi14', operator: 'lt', value: threshold }] }],
        action: { side: 'buy', sizing: { type: 'fixed-quantity', quantity: qty } },
        cooldownTicks: 15,
      }
      addStrategy(strategy)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create strategy.')
    }
  }

  const updateRisk = (enabled: boolean) => configureRiskControls({ ...advanced.riskConfig, enabled })
  const updateCharges = (enabled: boolean) => configureTransactionCharges({ ...advanced.chargeConfig, enabled })

  return <section className="panel advanced-trading-panel">
    <div className="panel-heading">
      <div><h2>Advanced automation & strategy desk</h2><p>Deterministic rules, portfolio guardrails and execution monitoring</p></div>
      <span className={`order-status ${advanced.tradingHalted ? 'cancelled' : 'filled'}`}>{advanced.tradingHalted ? 'RISK HALT' : 'MONITORING'}</span>
    </div>
    <div className="terminal-top-stats">
      <div className="stat-card panel"><span>Strategies</span><strong>{advanced.strategies.length}</strong><small>{advanced.strategies.filter((item) => item.enabled).length} enabled</small></div>
      <div className="stat-card panel"><span>Equity snapshots</span><strong>{advanced.equitySnapshots.length}</strong><small>Stock + options marks</small></div>
      <div className="stat-card panel"><span>Charge records</span><strong>{advanced.chargeLedger.length}</strong><small>{advanced.chargeConfig.enabled ? 'Charges enabled' : 'Charges disabled'}</small></div>
      <div className="stat-card panel"><span>Monitor events</span><strong>{advanced.monitorEvents.length}</strong><small>Signals and order outcomes</small></div>
    </div>
    <div className="terminal-layout advanced-trading-layout">
      <div className="terminal-main-column">
        <div className="panel">
          <div className="panel-heading"><div><h3>Rule-based strategy builder</h3><p>Current selected instrument · RSI entry example</p></div></div>
          <div className="strategy-builder-fields">
            <label className="terminal-field">Strategy name<input value={name} onChange={(event) => setName(event.target.value)}/></label>
            <label className="terminal-field">Quantity<input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)}/></label>
            <label className="terminal-field">Enter when RSI(14) is below<input type="number" min="0" max="100" step="1" value={rsiThreshold} onChange={(event) => setRsiThreshold(event.target.value)}/></label>
            <button className="secondary-button" onClick={createStrategy}>Create disabled strategy</button>
          </div>
          {error && <p className="terminal-error" role="alert">{error}</p>}
          <div className="automation-list">
            {advanced.strategies.map((strategy) => <div className="automation-row" key={strategy.id}>
              <span><b>{strategy.name}</b><small>{controller.game.stocks.find((item) => item.id === strategy.stockId)?.symbol ?? strategy.stockId} · {strategy.action.side.toUpperCase()} · {strategy.action.sizing.type === 'fixed-quantity' ? `${strategy.action.sizing.quantity} shares` : `${strategy.action.sizing.basisPoints} bps`}</small></span>
              <button className="table-action" onClick={() => setStrategyEnabled(strategy.id, !strategy.enabled)}>{strategy.enabled ? 'Pause' : 'Enable'}</button>
            </div>)}
            {advanced.strategies.length === 0 && <p className="muted">No strategies created yet.</p>}
          </div>
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Execution monitor</h3><p>Most recent strategy and automation events</p></div></div>
          <div className="terminal-table-wrap"><table className="terminal-table"><thead><tr><th>Tick</th><th>Strategy</th><th>Event</th><th>Details</th></tr></thead><tbody>
            {advanced.monitorEvents.slice(-12).reverse().map((event) => <tr key={event.id}><td>{event.tick}</td><td>{event.strategyId}</td><td>{event.type}</td><td>{event.message}</td></tr>)}
          </tbody></table>{advanced.monitorEvents.length === 0 && <p className="muted table-empty">No strategy events recorded.</p>}</div>
        </div>
      </div>
      <aside className="panel terminal-ticket">
        <div className="panel-heading"><div><h3>Risk controls</h3><p>Entry restrictions for stock and options trades</p></div></div>
        <p className="muted small">Maximum daily loss: {moneyPaise(advanced.riskConfig.maxDailyLossPaise)}</p>
        <button className="secondary-button full-width" onClick={() => updateRisk(!advanced.riskConfig.enabled)}>{advanced.riskConfig.enabled ? 'Disable risk controls' : 'Enable risk controls'}</button>
        {advanced.tradingHalted && <p className="terminal-error">{advanced.haltReasons.join('; ')}</p>}
        <div className="ticket-divider"/>
        <div className="panel-heading"><div><h3>Transaction charges</h3><p>Configurable simulation assumptions</p></div></div>
        <button className="secondary-button full-width" onClick={() => updateCharges(!advanced.chargeConfig.enabled)}>{advanced.chargeConfig.enabled ? 'Disable charges' : 'Enable charges'}</button>
        <p className="muted tiny">When enabled, fees are charged on executed stock and options fills. Rates are configurable modelling assumptions, not live exchange fee quotations.</p>
        <div className="ticket-divider"/>
        <div className="panel-heading"><div><h3>Portfolio performance</h3><p>Latest combined equity snapshot</p></div></div>
        {advanced.equitySnapshots.length > 0 ? <div className="order-preview">
          <div><span>Equity</span><b>{moneyPaise(advanced.equitySnapshots.at(-1)!.equityPaise)}</b></div>
          <div><span>Stock market value</span><b>{moneyPaise(advanced.equitySnapshots.at(-1)!.stockMarketValuePaise)}</b></div>
          <div><span>Options market value</span><b>{moneyPaise(advanced.equitySnapshots.at(-1)!.optionMarketValuePaise)}</b></div>
          <div><span>Maximum drawdown</span><b>{(advanced.equitySnapshots.reduce((maximum, item) => Math.max(maximum, item.drawdownBps), 0) / 100).toFixed(2)}%</b></div>
        </div> : <p className="muted small">Snapshots will appear as the simulation advances.</p>}
      </aside>
    </div>
  </section>
}
