import { useState } from 'react'
import { useSimulationStore } from '../../features/simulation/simulationStore'
import type { EconomicSettings, NewsPacing, SimulationMode } from '../../engine/economy/types'
import { formatIST } from '../../engine/clock'
import { runEconomicScenario, type ScenarioResult } from '../../engine/economy/scenario'

const money = (value: number) => `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr`
const pct = (value: number) => `${(value * 100).toFixed(2)}%`

export function EconomicWorkspace() {
  const controller = useSimulationStore((state) => state.controller)
  const updateSettings = useSimulationStore((state) => state.updateEconomicSettings)
  const markNewsRead = useSimulationStore((state) => state.markEconomicNewsRead)
  const economic = controller?.game.economic
  const [scenarioResult, setScenarioResult] = useState<ScenarioResult | null>(null)
  const stocks = controller?.game.stocks ?? []
  const companyRows = economic?.companies.map((company) => ({
    company, stock: stocks.find((stock) => stock.id === company.companyId),
  })).filter((row) => row.stock).sort((a, b) => b.company.financialHealth - a.company.financialHealth) ?? []
  if (!economic) return <main className="page-content"><p className="muted">Economic simulation state is unavailable.</p></main>
  const set = (patch: Partial<EconomicSettings>) => updateSettings(patch)
  const primary = companyRows.filter((row) => row.company.companyId < 30)
  const extended = companyRows.filter((row) => row.company.companyId >= 30)
  const urgentAlerts = economic.news.filter((article) => !article.read && (article.importance === 'critical' || article.importance === 'high'))
  return <main className="page-content economy-workspace">
    <div className="page-intro"><div><p className="eyebrow">LIVERMORE ECONOMIC MODEL</p><h1>Economic simulation</h1><p className="muted">A connected view of macroeconomic conditions, company health, business dependencies and market information.</p></div><div className="session-pill"><span className="status-dot"/> {economic.settings.mode === 'economic' ? 'ECONOMIC MODE' : 'CLASSIC MODE'}</div></div>
    <section className="panel economy-settings">
      <div className="panel-heading"><div><h2>Simulation configuration</h2><p className="muted">Market mode and information delivery are independent controls.</p></div></div>
      <div className="economy-control-grid">
        <label>Market mode<select value={economic.settings.mode} onChange={(event) => set({ mode: event.target.value as SimulationMode })}><option value="classic">Classic Market</option><option value="economic">Economic Simulation</option></select></label>
        <label>News pacing<select value={economic.settings.newsPacing} onChange={(event) => set({ newsPacing: event.target.value as NewsPacing })}><option value="slow">Slow</option><option value="standard">Standard</option><option value="advanced">Advanced</option></select></label>
        <label>Event frequency<select value={economic.settings.eventFrequency} onChange={(event) => set({ eventFrequency: event.target.value as EconomicSettings['eventFrequency'] })}><option value="quiet">Quiet</option><option value="normal">Normal</option><option value="active">Active</option></select></label>
      </div>
      <div className="economy-toggle-grid">
        {([['newsEnabled', 'News generation'], ['marketModulationEnabled', 'Economic price modulation'], ['fundamentalsEnabled', 'Company fundamentals'], ['supplyChainEnabled', 'Supply-chain propagation']] as const).map(([key, label]) => <label key={key}><input type="checkbox" checked={economic.settings[key]} onChange={(event) => set({ [key]: event.target.checked } as Partial<EconomicSettings>)} disabled={economic.settings.mode === 'classic'}/><span>{label}</span></label>)}
      </div>
      {economic.settings.mode === 'classic' && <p className="muted small">Classic mode preserves the original price model. Economic settings are retained for when Economic Simulation is enabled.</p>}
    </section>
    <div className="economy-kpi-grid">
      <div className="stat-card panel"><span>Economic regime</span><strong>{economic.world.regime.replaceAll('-', ' ')}</strong><small>Current macro environment</small></div>
      <div className="stat-card panel"><span>GDP growth</span><strong>{pct(economic.world.gdpGrowth)}</strong><small>Simulated annual rate</small></div>
      <div className="stat-card panel"><span>Inflation</span><strong>{pct(economic.world.inflation)}</strong><small>Simulated annual rate</small></div>
      <div className="stat-card panel"><span>Policy rate</span><strong>{pct(economic.world.repoRate)}</strong><small>Modelled central-bank rate</small></div>
      <div className="stat-card panel"><span>Crude oil</span><strong>${economic.world.crudeOil.toFixed(2)}</strong><small>Simulated index price</small></div>
      <div className="stat-card panel"><span>Consumer demand</span><strong>{economic.world.consumerDemand.toFixed(1)}</strong><small>Index · base 100</small></div>
      <div className="stat-card panel"><span>Unemployment</span><strong>{pct(economic.world.unemployment)}</strong><small>Simulated labour market</small></div>
      <div className="stat-card panel"><span>Currency index</span><strong>{economic.world.currencyIndex.toFixed(1)}</strong><small>Base 100</small></div>
      <div className="stat-card panel"><span>Industrial metals</span><strong>{economic.world.industrialMetals.toFixed(1)}</strong><small>Commodity index · base 100</small></div>
      <div className="stat-card panel"><span>Credit growth</span><strong>{pct(economic.world.creditGrowth)}</strong><small>Simulated annual rate</small></div>
      <div className="stat-card panel"><span>Government spending</span><strong>{economic.world.governmentSpendingIndex.toFixed(1)}</strong><small>Index · base 100</small></div>
    </div>
    <section className="panel economy-alert-strip"><div><strong>Economic alerts</strong><span>{urgentAlerts.length} unread high-priority alerts</span></div>{urgentAlerts.length ? <ul>{urgentAlerts.slice(-5).reverse().map((article) => <li key={article.id}>{article.headline}</li>)}</ul> : <p className="muted small">No unread high-priority alerts.</p>}</section>
    <div className="economy-two-column">
      <section className="panel"><div className="panel-heading"><div><h2>Economic news</h2><p className="muted">Published reports linked to simulation events.</p></div><span className="neutral-pill">{economic.news.length} stories</span></div>
        {economic.news.length ? <div className="economy-news-list">{economic.news.slice(-12).reverse().map((article) => <article key={article.id} className="economy-news-item"><div className="economy-news-meta"><span>{article.category}</span><span className={`importance-${article.importance}`}>{article.importance}</span>{!article.read && <button className="news-read-button" onClick={() => markNewsRead(article.id)}>Mark read</button>}</div><h3>{article.headline}</h3><p>{article.summary}</p><small>Event {article.eventId}</small></article>)}</div> : <div className="empty-panel-state"><p>No public stories have been published yet.</p><small className="muted">Events and news are generated as simulated days advance in Economic Simulation mode.</small></div>}
      </section>
      <section className="panel"><div className="panel-heading"><div><h2>Recent economic events</h2><p className="muted">Underlying developments, including unpublished events.</p></div><span className="neutral-pill">{economic.events.length} events</span></div>
        {economic.events.length ? <div className="economy-event-list">{economic.events.slice(-12).reverse().map((event) => <article key={event.id} className="economy-event-item"><div><strong>{event.title}</strong><span>{event.category} · {event.status}</span></div><div className="event-severity"><span style={{ width: `${event.severity * 100}%` }}/></div></article>)}</div> : <div className="empty-panel-state"><p>No events generated yet.</p></div>}
      </section>
    </div>
    <section className="panel"><div className="panel-heading"><div><h2>Company financial health</h2><p className="muted">All 60 companies have independent operating and financial state.</p></div><span className="neutral-pill">{primary.length} primary · {extended.length} extended</span></div>
      <div className="company-tier-heading"><strong>Livermore 30 · Primary economy</strong><span>Benchmark constituents</span></div>
      <div className="economy-company-table"><div className="economy-company-row header"><span>Company</span><span>Revenue</span><span>Net profit</span><span>Cash</span><span>Debt</span><span>Growth</span><span>Health</span></div>{primary.slice(0, 30).map(({ company, stock }) => <div className="economy-company-row" key={company.companyId}><span><strong>{stock?.symbol}</strong><small>{stock?.name}</small></span><span>{money(company.revenueCr)}</span><span>{money(company.netProfitCr)}</span><span>{money(company.cashCr)}</span><span>{money(company.debtCr)}</span><span>{pct(company.revenueGrowth)}</span><span><i className="health-track"><i style={{ width: `${company.financialHealth}%` }}/></i>{company.financialHealth.toFixed(0)}</span></div>)}</div>
      <div className="company-tier-heading"><strong>Extended economy · Additional 30</strong><span>Supporting and interconnected companies</span></div>
      <div className="economy-company-table">{extended.map(({ company, stock }) => <div className="economy-company-row" key={company.companyId}><span><strong>{stock?.symbol}</strong><small>{stock?.name}</small></span><span>{money(company.revenueCr)}</span><span>{money(company.netProfitCr)}</span><span>{money(company.cashCr)}</span><span>{money(company.debtCr)}</span><span>{pct(company.revenueGrowth)}</span><span><i className="health-track"><i style={{ width: `${company.financialHealth}%` }}/></i>{company.financialHealth.toFixed(0)}</span></div>)}</div>
    </section>

    <section className="panel"><div className="panel-heading"><div><h2>Scenario lab</h2><p className="muted">Run hypothetical shocks on an isolated copy of the economic state. Your active simulation and portfolio are not changed.</p></div><span className="neutral-pill">Sandbox</span></div>
      <div className="scenario-actions"><button className="secondary-button" disabled={economic.settings.mode !== 'economic'} onClick={() => setScenarioResult(runEconomicScenario(economic, { type: 'repo-shock', basisPoints: 50 }, controller?.game.tick ?? 0))}>Repo rate +50 bps</button><button className="secondary-button" disabled={economic.settings.mode !== 'economic'} onClick={() => setScenarioResult(runEconomicScenario(economic, { type: 'crude-shock', percentage: 10 }, controller?.game.tick ?? 0))}>Crude oil +10%</button><button className="secondary-button" disabled={economic.settings.mode !== 'economic'} onClick={() => { const supplier = economic.relationships[0]?.supplierId ?? 0; setScenarioResult(runEconomicScenario(economic, { type: 'supplier-disruption', supplierId: supplier }, controller?.game.tick ?? 0)) }}>Disrupt a supplier</button></div>
      {economic.settings.mode === 'classic' && <p className="muted small">Switch to Economic Simulation to run isolated scenarios.</p>}
      {scenarioResult && <div className="scenario-result"><strong>{scenarioResult.summary}</strong><span>{scenarioResult.affectedCompanyIds.length} companies identified as directly exposed. Primary simulation unchanged.</span></div>}
    </section>
    <section className="panel"><div className="panel-heading"><div><h2>Impact attribution</h2><p className="muted">Traceable company-level explanations from processed events.</p></div><span className="neutral-pill">{economic.impacts.length} records</span></div>
      {economic.impacts.length ? <div className="economy-impact-list">{economic.impacts.slice(-12).reverse().map((impact, index) => { const stock = stocks.find((item) => item.id === impact.companyId); return <article key={`${impact.eventId}-${impact.companyId}-${index}`}><div><strong>{stock?.symbol ?? `Company ${impact.companyId + 1}`}</strong><span>{impact.eventId}</span></div><p>{impact.explanation}</p><small>Revenue growth Δ {pct(impact.revenueGrowthDelta)} · Cost Δ {pct(impact.costDelta)} · Risk Δ {pct(impact.riskDelta)}</small></article> })}</div> : <p className="muted small">Impact records will appear as events reach their operational effective time.</p>}
    </section>
    <section className="panel"><div className="panel-heading"><div><h2>Economic calendar</h2><p className="muted">Scheduled indicator releases, earnings windows and policy reviews.</p></div><span className="neutral-pill">{economic.calendar.filter((item) => !item.completed).length} upcoming</span></div><div className="economy-event-list">{economic.calendar.map((item) => <article className="economy-event-item" key={item.id}><div><strong>{item.title}</strong><span>{item.category} · {item.completed ? 'completed' : 'scheduled'}</span></div><small>{formatIST(item.scheduledAt)}</small></article>)}</div></section>
    <section className="panel"><div className="panel-heading"><div><h2>Business network</h2><p className="muted">Supplier/customer links across both company groups.</p></div><span className="neutral-pill">{economic.relationships.length} relationships</span></div>
      <div className="economy-network-grid">{economic.relationships.slice(0, 16).map((edge) => <div className="economy-network-edge" key={edge.id}><span>Company {edge.supplierId + 1}</span><b>→</b><span>Company {edge.customerId + 1}</span><small>{edge.input} · {(edge.dependency * 100).toFixed(0)}% dependency {edge.active ? '' : '· disrupted'}</small></div>)}</div>
    </section>
  </main>
}
