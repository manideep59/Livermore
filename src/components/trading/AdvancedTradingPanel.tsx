import { useState } from 'react'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import {
  type StrategyConditionGroup,
  type StrategyDefinition,
  type StrategyMetric,
  type StrategyOperator,
} from '../../engine/trading/strategy'
import {
  createConditionalEntryRule,
  createScheduledExitRule,
} from '../../engine/trading/advancedAutomation'

function moneyPaise(value: number): string {
  return `₹${(value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const METRICS: { value: StrategyMetric; label: string }[] = [
  { value: 'pricePaise', label: 'Price (paise)' },
  { value: 'dailyChangeBps', label: 'Daily change (bps)' },
  { value: 'rsi14', label: 'RSI (14)' },
  { value: 'ema20', label: 'EMA (20)' },
  { value: 'ema50', label: 'EMA (50)' },
  { value: 'macdHistogram', label: 'MACD histogram' },
]
const OPERATORS: { value: StrategyOperator; label: string }[] = [
  { value: 'lt', label: 'Less than' },
  { value: 'lte', label: 'Less than or equal' },
  { value: 'gt', label: 'Greater than' },
  { value: 'gte', label: 'Greater than or equal' },
  { value: 'crosses-above', label: 'Crosses above' },
  { value: 'crosses-below', label: 'Crosses below' },
]

export function AdvancedTradingPanel({ stockId }: { stockId: number }) {
  const controller = useSimulationStore((state) => state.controller)
  const addStrategy = useSimulationStore((state) => state.addStrategy)
  const updateStrategy = useSimulationStore((state) => state.updateStrategy)
  const setStrategyEnabled = useSimulationStore((state) => state.setStrategyEnabled)
  const addConditionalEntry = useSimulationStore((state) => state.addConditionalEntry)
  const cancelConditionalEntry = useSimulationStore((state) => state.cancelConditionalEntry)
  const addScheduledExit = useSimulationStore((state) => state.addScheduledExit)
  const cancelScheduledExit = useSimulationStore((state) => state.cancelScheduledExit)
  const configureRiskControls = useSimulationStore((state) => state.configureRiskControls)
  const configureTransactionCharges = useSimulationStore((state) => state.configureTransactionCharges)

  const [name, setName] = useState('RSI pullback')
  const [quantity, setQuantity] = useState('1')
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [cooldown, setCooldown] = useState('15')
  const [join, setJoin] = useState<'and' | 'or'>('and')
  const [metric1, setMetric1] = useState<StrategyMetric>('rsi14')
  const [operator1, setOperator1] = useState<StrategyOperator>('lt')
  const [value1, setValue1] = useState('30')
  const [secondEnabled, setSecondEnabled] = useState(true)
  const [metric2, setMetric2] = useState<StrategyMetric>('pricePaise')
  const [operator2, setOperator2] = useState<StrategyOperator>('gt')
  const [value2, setValue2] = useState('1000')
  const [entryExpiryMinutes, setEntryExpiryMinutes] = useState('240')
  const [scheduledMinutes, setScheduledMinutes] = useState('60')
  const [scheduledQuantity, setScheduledQuantity] = useState('1')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editingId, setEditingId] = useState('')
  const [editingName, setEditingName] = useState('')
  const [editingQuantity, setEditingQuantity] = useState('1')
  const [riskDailyLoss, setRiskDailyLoss] = useState<string | null>(null)
  const [riskExposurePercent, setRiskExposurePercent] = useState<string | null>(null)
  const [riskTradePercent, setRiskTradePercent] = useState<string | null>(null)
  const [riskMaxPositions, setRiskMaxPositions] = useState<string | null>(null)
  const [riskMaxOrders, setRiskMaxOrders] = useState<string | null>(null)
  const [chargeInputs, setChargeInputs] = useState<Record<string, string>>({})

  const advanced = controller?.advancedTrading
  if (!controller || !advanced) return null

  const buildConditions = (): StrategyConditionGroup[] => {
    const conditions: StrategyConditionGroup['conditions'] = [{
      metric: metric1,
      operator: operator1,
      value: Number(value1),
    }]
    if (secondEnabled) {
      conditions.push({
        metric: metric2,
        operator: operator2,
        value: Number(value2),
      })
    }
    if (conditions.some((condition) => !Number.isFinite(condition.value))) {
      throw new Error('Condition values must be valid numbers.')
    }
    return [{ join, conditions }]
  }

  const validateCommon = () => {
    const qty = Number(quantity)
    if (!name.trim()) throw new Error('Enter a strategy or rule name.')
    if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Quantity must be a positive whole number.')
    return qty
  }

  const createStrategy = () => {
    setError('')
    setNotice('')
    try {
      const qty = validateCommon()
      const cooldownTicks = Number(cooldown)
      if (!Number.isSafeInteger(cooldownTicks) || cooldownTicks < 0) throw new Error('Cooldown must be a non-negative whole number of ticks.')
      const strategy: StrategyDefinition = {
        id: `STR-${controller.game.tick}-${advanced.strategies.length + 1}`,
        name: name.trim(),
        stockId,
        enabled: false,
        createdAt: controller.game.tick,
        conditions: buildConditions(),
        action: { side, sizing: { type: 'fixed-quantity', quantity: qty } },
        cooldownTicks,
      }
      addStrategy(strategy)
      setNotice('Strategy created disabled. Review it and enable it when ready.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create strategy.')
    }
  }

  const createConditional = () => {
    setError('')
    setNotice('')
    try {
      const qty = validateCommon()
      const expiryMinutes = Number(entryExpiryMinutes)
      if (!Number.isSafeInteger(expiryMinutes) || expiryMinutes <= 0) throw new Error('Entry expiry must be a positive number of minutes.')
      const rule = createConditionalEntryRule({
        id: `ENTRY-${controller.game.tick}-${advanced.conditionalEntryRules.length + 1}`,
        stockId,
        side,
        quantity: qty,
        conditions: buildConditions(),
        createdAt: controller.game.tick,
        expiresAt: controller.game.tick + expiryMinutes,
      })
      addConditionalEntry(rule)
      setNotice('Conditional entry created and active.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create conditional entry.')
    }
  }

  const createScheduled = () => {
    setError('')
    setNotice('')
    try {
      const minutes = Number(scheduledMinutes)
      const qty = Number(scheduledQuantity)
      if (!Number.isSafeInteger(minutes) || minutes <= 0) throw new Error('Scheduled exit time must be a positive number of minutes.')
      if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Scheduled exit quantity must be a positive whole number.')
      addScheduledExit(createScheduledExitRule({
        id: `EXIT-${controller.game.tick}-${advanced.scheduledExitRules.length + 1}`,
        stockId,
        quantity: qty,
        createdAt: controller.game.tick,
        executeAt: controller.game.tick + minutes,
      }))
      setNotice('Scheduled exit created.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create scheduled exit.')
    }
  }

  const saveStrategyEdit = (strategy: StrategyDefinition) => {
    try {
      const qty = Number(editingQuantity)
      if (!editingName.trim()) throw new Error('Strategy name cannot be empty.')
      if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Strategy quantity must be a positive whole number.')
      updateStrategy({
        ...strategy,
        name: editingName.trim(),
        action: { ...strategy.action, sizing: { type: 'fixed-quantity', quantity: qty } },
      })
      setEditingId('')
      setNotice('Strategy updated.')
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to update strategy.')
    }
  }

  const updateRisk = (enabled: boolean) => configureRiskControls({ ...advanced.riskConfig, enabled })
  const saveRiskSettings = () => {
    try {
      configureRiskControls({
        ...advanced.riskConfig,
        maxDailyLossPaise: Math.round(Number(riskDailyLoss ?? String(advanced.riskConfig.maxDailyLossPaise / 100)) * 100),
        maxExposureBps: Math.round(Number(riskExposurePercent ?? String(advanced.riskConfig.maxExposureBps / 100)) * 100),
        maxTradeAllocationBps: Math.round(Number(riskTradePercent ?? String(advanced.riskConfig.maxTradeAllocationBps / 100)) * 100),
        maxOpenPositions: Number(riskMaxPositions ?? String(advanced.riskConfig.maxOpenPositions)),
        maxOpenOrders: Number(riskMaxOrders ?? String(advanced.riskConfig.maxOpenOrders)),
      })
      setNotice('Risk-control limits saved.')
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save risk limits.')
    }
  }
  const updateCharges = (enabled: boolean) => configureTransactionCharges({ ...advanced.chargeConfig, enabled })
  const saveChargeSettings = () => {
    try {
      const value = (instrument: 'equity' | 'option', key: string, fallback: number) =>
        Number(chargeInputs[`${instrument}.${key}`] ?? String(fallback))
      const makeRates = (instrument: 'equity' | 'option') => {
        const base = advanced.chargeConfig[instrument]
        return {
          ...base,
          brokerageBps: value(instrument, 'brokerageBps', base.brokerageBps),
          brokerageCapPaise: Math.round(value(instrument, 'brokerageCapRupees', base.brokerageCapPaise / 100) * 100),
          sttBuyBps: value(instrument, 'sttBuyBps', base.sttBuyBps),
          sttSellBps: value(instrument, 'sttSellBps', base.sttSellBps),
          exchangeBps: value(instrument, 'exchangeBps', base.exchangeBps),
          sebiBps: value(instrument, 'sebiBps', base.sebiBps),
          stampDutyBuyBps: value(instrument, 'stampDutyBuyBps', base.stampDutyBuyBps),
          gstBps: value(instrument, 'gstBps', base.gstBps),
        }
      }
      configureTransactionCharges({
        ...advanced.chargeConfig,
        equity: makeRates('equity'),
        option: makeRates('option'),
      })
      setNotice('Transaction-charge assumptions saved.')
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save charge assumptions.')
    }
  }


  return <section className="panel advanced-trading-panel">
    <div className="panel-heading">
      <div><h2>Advanced automation & strategy desk</h2><p>Rule-based strategies, scheduled actions, portfolio guardrails and execution monitoring</p></div>
      <span className={`order-status ${advanced.tradingHalted ? 'cancelled' : 'filled'}`}>{advanced.tradingHalted ? 'RISK HALT' : 'MONITORING'}</span>
    </div>
    <div className="terminal-top-stats">
      <div className="stat-card panel"><span>Strategies</span><strong>{advanced.strategies.length}</strong><small>{advanced.strategies.filter((item) => item.enabled).length} enabled</small></div>
      <div className="stat-card panel"><span>Equity snapshots</span><strong>{advanced.equitySnapshots.length}</strong><small>Stock + options marks</small></div>
      <div className="stat-card panel"><span>Charge records</span><strong>{advanced.chargeLedger.length}</strong><small>{advanced.chargeConfig.enabled ? 'Charges enabled' : 'Charges disabled'}</small></div>
      <div className="stat-card panel"><span>Monitor events</span><strong>{advanced.monitorEvents.length}</strong><small>Signals and order outcomes</small></div>
    </div>

    <div className="panel">
      <div className="panel-heading"><div><h3>Strategy builder</h3><p>Combine price and indicator conditions with AND/OR logic</p></div></div>
      <div className="strategy-builder-fields">
        <label className="terminal-field">Strategy name<input value={name} onChange={(event) => setName(event.target.value)}/></label>
        <label className="terminal-field">Action<select value={side} onChange={(event) => setSide(event.target.value as 'buy' | 'sell')}><option value="buy">Buy</option><option value="sell">Sell</option></select></label>
        <label className="terminal-field">Quantity<input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)}/></label>
        <label className="terminal-field">Cooldown (ticks)<input type="number" min="0" step="1" value={cooldown} onChange={(event) => setCooldown(event.target.value)}/></label>
        <label className="terminal-field">Condition logic<select value={join} onChange={(event) => setJoin(event.target.value as 'and' | 'or')}><option value="and">All conditions (AND)</option><option value="or">Any condition (OR)</option></select></label>
        <label className="terminal-field">First metric<select value={metric1} onChange={(event) => setMetric1(event.target.value as StrategyMetric)}>{METRICS.map((metric) => <option key={metric.value} value={metric.value}>{metric.label}</option>)}</select></label>
        <label className="terminal-field">Operator<select value={operator1} onChange={(event) => setOperator1(event.target.value as StrategyOperator)}>{OPERATORS.map((operator) => <option key={operator.value} value={operator.value}>{operator.label}</option>)}</select></label>
        <label className="terminal-field">Value<input type="number" step="any" value={value1} onChange={(event) => setValue1(event.target.value)}/></label>
        <label className="terminal-field"><span>Second condition</span><select value={secondEnabled ? 'yes' : 'no'} onChange={(event) => setSecondEnabled(event.target.value === 'yes')}><option value="yes">Enabled</option><option value="no">Disabled</option></select></label>
        {secondEnabled && <>
          <label className="terminal-field">Second metric<select value={metric2} onChange={(event) => setMetric2(event.target.value as StrategyMetric)}>{METRICS.map((metric) => <option key={metric.value} value={metric.value}>{metric.label}</option>)}</select></label>
          <label className="terminal-field">Second operator<select value={operator2} onChange={(event) => setOperator2(event.target.value as StrategyOperator)}>{OPERATORS.map((operator) => <option key={operator.value} value={operator.value}>{operator.label}</option>)}</select></label>
          <label className="terminal-field">Second value<input type="number" step="any" value={value2} onChange={(event) => setValue2(event.target.value)}/></label>
        </>}
      </div>
      <div className="strategy-builder-fields">
        <button className="secondary-button" onClick={createStrategy}>Create strategy</button>
        <button className="secondary-button" onClick={createConditional}>Create conditional entry</button>
        <label className="terminal-field">Entry expires in minutes<input type="number" min="1" value={entryExpiryMinutes} onChange={(event) => setEntryExpiryMinutes(event.target.value)}/></label>
      </div>
      {error && <p className="terminal-error" role="alert">{error}</p>}
      {notice && <p className="muted" role="status">{notice}</p>}
    </div>

    <div className="terminal-layout advanced-trading-layout">
      <div className="terminal-main-column">
        <div className="panel">
          <div className="panel-heading"><div><h3>Saved strategies</h3><p>Edit the name and fixed quantity, then enable or pause a strategy</p></div></div>
          <div className="automation-list">
            {advanced.strategies.map((strategy) => <div className="automation-row" key={strategy.id}>
              {editingId === strategy.id ? <div className="strategy-builder-fields">
                <label className="terminal-field">Name<input value={editingName} onChange={(event) => setEditingName(event.target.value)}/></label>
                <label className="terminal-field">Quantity<input type="number" min="1" value={editingQuantity} onChange={(event) => setEditingQuantity(event.target.value)}/></label>
                <button className="table-action" onClick={() => saveStrategyEdit(strategy)}>Save</button>
                <button className="table-action" onClick={() => setEditingId('')}>Cancel</button>
              </div> : <>
                <span><b>{strategy.name}</b><small>{controller.game.stocks.find((item) => item.id === strategy.stockId)?.symbol ?? strategy.stockId} · {strategy.action.side.toUpperCase()} · {strategy.action.sizing.type === 'fixed-quantity' ? `${strategy.action.sizing.quantity} shares` : `${strategy.action.sizing.basisPoints} bps`} · {strategy.conditions[0]?.conditions.length ?? 0} conditions</small></span>
                <button className="table-action" onClick={() => { setEditingId(strategy.id); setEditingName(strategy.name); setEditingQuantity(String(strategy.action.sizing.type === 'fixed-quantity' ? strategy.action.sizing.quantity : 1)) }}>Edit</button>
                <button className="table-action" onClick={() => setStrategyEnabled(strategy.id, !strategy.enabled)}>{strategy.enabled ? 'Pause' : 'Enable'}</button>
              </>}
            </div>)}
            {advanced.strategies.length === 0 && <p className="muted">No strategies created yet.</p>}
          </div>
        </div>

        <div className="panel">
          <div className="panel-heading"><div><h3>Conditional entries</h3><p>Rules trigger once when their conditions are met or expire</p></div></div>
          <div className="automation-list">
            {advanced.conditionalEntryRules.map((rule) => <div className="automation-row" key={rule.id}>
              <span><b>{rule.id}</b><small>{rule.side.toUpperCase()} {rule.quantity} · {rule.status.toUpperCase()} · stock {rule.stockId}</small></span>
              {rule.status === 'active' && <button className="table-action" onClick={() => cancelConditionalEntry(rule.id)}>Cancel</button>}
            </div>)}
            {advanced.conditionalEntryRules.length === 0 && <p className="muted">No conditional entries.</p>}
          </div>
        </div>

        <div className="panel">
          <div className="panel-heading"><div><h3>Scheduled exits</h3><p>Sell a fixed quantity at a future simulation tick</p></div></div>
          <div className="strategy-builder-fields">
            <label className="terminal-field">Exit in minutes<input type="number" min="1" value={scheduledMinutes} onChange={(event) => setScheduledMinutes(event.target.value)}/></label>
            <label className="terminal-field">Quantity<input type="number" min="1" value={scheduledQuantity} onChange={(event) => setScheduledQuantity(event.target.value)}/></label>
            <button className="secondary-button" onClick={createScheduled}>Schedule exit for selected stock</button>
          </div>
          <div className="automation-list">
            {advanced.scheduledExitRules.map((rule) => <div className="automation-row" key={rule.id}>
              <span><b>{rule.id}</b><small>SELL {rule.quantity} · tick {rule.executeAt} · {rule.status.toUpperCase()}</small></span>
              {rule.status === 'active' && <button className="table-action" onClick={() => cancelScheduledExit(rule.id)}>Cancel</button>}
            </div>)}
            {advanced.scheduledExitRules.length === 0 && <p className="muted">No scheduled exits.</p>}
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
        <div className="strategy-builder-fields">
          <label className="terminal-field">Max daily loss (₹)<input type="number" min="0" step="1" value={riskDailyLoss ?? String(advanced.riskConfig.maxDailyLossPaise / 100)} onChange={(event) => setRiskDailyLoss(event.target.value)}/></label>
          <label className="terminal-field">Max exposure (%)<input type="number" min="0" max="100" step="0.1" value={riskExposurePercent ?? String(advanced.riskConfig.maxExposureBps / 100)} onChange={(event) => setRiskExposurePercent(event.target.value)}/></label>
          <label className="terminal-field">Max trade allocation (%)<input type="number" min="0" max="100" step="0.1" value={riskTradePercent ?? String(advanced.riskConfig.maxTradeAllocationBps / 100)} onChange={(event) => setRiskTradePercent(event.target.value)}/></label>
          <label className="terminal-field">Max open positions<input type="number" min="0" step="1" value={riskMaxPositions ?? String(advanced.riskConfig.maxOpenPositions)} onChange={(event) => setRiskMaxPositions(event.target.value)}/></label>
          <label className="terminal-field">Max open orders<input type="number" min="0" step="1" value={riskMaxOrders ?? String(advanced.riskConfig.maxOpenOrders)} onChange={(event) => setRiskMaxOrders(event.target.value)}/></label>
          <button className="secondary-button full-width" onClick={saveRiskSettings}>Save risk limits</button>
        </div>
        <button className="secondary-button full-width" onClick={() => updateRisk(!advanced.riskConfig.enabled)}>{advanced.riskConfig.enabled ? 'Disable risk controls' : 'Enable risk controls'}</button>
        {advanced.tradingHalted && <p className="terminal-error">{advanced.haltReasons.join('; ')}</p>}
        <div className="ticket-divider"/>
        <div className="panel-heading"><div><h3>Transaction charges</h3><p>Configurable simulation assumptions</p></div></div>
        {(['equity', 'option'] as const).map((instrument) => {
          const rates = advanced.chargeConfig[instrument]
          const title = instrument === 'equity' ? 'Equity charges' : 'Options charges'
          const fields = [
            ['brokerageBps', 'Brokerage (bps)', rates.brokerageBps, '0.01'],
            ['brokerageCapRupees', 'Brokerage cap (₹)', rates.brokerageCapPaise / 100, '0.01'],
            ['sttBuyBps', 'STT buy (bps)', rates.sttBuyBps, '0.01'],
            ['sttSellBps', 'STT sell (bps)', rates.sttSellBps, '0.01'],
            ['exchangeBps', 'Exchange (bps)', rates.exchangeBps, '0.01'],
            ['sebiBps', 'SEBI (bps)', rates.sebiBps, '0.001'],
            ['stampDutyBuyBps', 'Stamp duty buy (bps)', rates.stampDutyBuyBps, '0.01'],
            ['gstBps', 'GST (bps)', rates.gstBps, '1'],
          ] as const
          return <div className="panel" key={instrument}>
            <h4>{title}</h4>
            <div className="strategy-builder-fields">
              {fields.map(([key, label, fallback, step]) => {
                const inputKey = `${instrument}.${key}`
                return <label className="terminal-field" key={key}>{label}<input type="number" min="0" step={step} value={chargeInputs[inputKey] ?? String(fallback)} onChange={(event) => setChargeInputs((current) => ({ ...current, [inputKey]: event.target.value }))}/></label>
              })}
            </div>
          </div>
        })}
        <button className="secondary-button full-width" onClick={saveChargeSettings}>Save charge assumptions</button>
        <button className="secondary-button full-width" onClick={() => updateCharges(!advanced.chargeConfig.enabled)}>{advanced.chargeConfig.enabled ? 'Disable charges' : 'Enable charges'}</button>
        <p className="muted tiny">Rates are configurable modelling assumptions, not live exchange fee quotations.</p>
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
