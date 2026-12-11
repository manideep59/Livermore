Livermore
Livermore is a deterministic, Indian-market-inspired stock and options trading simulation. It combines a pure TypeScript market/trading engine with a React-based analytical terminal.
The project is a simulation, not a brokerage connection. All prices, orders, fills, balances and positions are generated or maintained by the local simulation engine.
Product direction
Livermore is designed to feel like an institutional market-analysis environment first and a trading simulator second.
Visual direction:
Institutional trading terminal + minimalist fintech + advanced analytics.
Palette: black `#000000`, midnight `#0B132B`, navy `#1C2541`, steel blue `#3A506B`, teal `#5BC0BE`.
Semantic colours: positive `#35D07F`, negative `#FF647C`, warning `#F6BD60`.
Minimal and Detailed dashboard modes.
No neon, glow or futuristic visual treatment.
Current capabilities
Market simulation
Deterministic seeded market and company generation.
60 simulated companies: a market-cap-ranked primary 30 and an extended 30-company universe. The Livermore 30 benchmark is equal-weighted across the primary constituents.
Simulated Indian market sessions and market clock.
Price generation, market context, circuit limits and minute-volume generation.
Recorded OHLCV market candles and market history.
Market discovery and analytics
Market breadth and sector performance.
Company market board, gainers, decliners and most-active lists.
Company details and instrument selection.
Market benchmark and analytics panels based on engine data.
Interactive chart workspace
Candlestick and volume charts using TradingView Lightweight Charts 5.3.
1m, 5m, 15m, 1h and daily intervals.
SMA, EMA, VWAP, Bollinger Bands, RSI and MACD.
Crosshair, zoom, pan, chart resizing and full-screen chart view.
Multiple configurable chart panels and saved dashboard layout preferences.
Portfolio and trading intelligence
Account cash, reserved cash, holdings, average cost and portfolio P&L.
Stock orders, execution ledger and order status.
Sector allocation, portfolio performance reconstruction and risk analytics.
Trade markers on the relevant stock chart.
Open options positions, options orders, theoretical marks and supported Greeks/margin information.
Historical stock equity reconstruction from actual fills and recorded candles. Historical options equity is not fabricated where historical options marks were not persisted.
Trading terminal (Step 10.6)
Searchable market watchlist with simulated prices and daily movement.
Selected-instrument quote and candlestick chart.
Stock buy/sell order ticket with market and limit orders.
Quantity and limit-price validation plus estimated gross-notional preview.
Pending stock order list and cancellation.
Completed execution ledger with execution time, quantity, price and notional.
Stop-loss / take-profit OCO protection for an existing stock holding.
Keyboard shortcuts: `Ctrl+B` for Buy and `Ctrl+S` for Sell.
Existing application command palette shortcut: `Ctrl+K`.
Existing simulation clock, play/pause and speed controls.
Execution behaviour: placing an order adds it to the engine order book. The UI reports acceptance, not a fill. The simulation engine determines if and when a pending order executes on a subsequent market-processing tick.
Charges limitation: the current stock execution engine does not model brokerage, STT, GST or exchange fees. The order preview therefore shows gross notional and explicitly excludes those charges; it does not invent a zero-fee claim.
Stock/options separation: the Step 10.6 terminal ticket provides the stock order-entry workflow. Dedicated options order entry and management are provided by the Step 10.7 Options workspace and options controller lifecycle.
Options trading terminal (Step 10.7)
Options chain with calls/puts, simulated expiries, strike selection and model bid/ask quotes.
Contract valuation, implied volatility and Greeks (Delta, Gamma, Theta and Vega).
Buy/open, sell/open, sell/close and buy/close actions through the options controller.
Market and supported limit-order workflows, lot validation, premium estimation and short-margin reservation.
Options positions, pending/completed orders, execution history and cancellation/modification where supported by the order lifecycle.
Strategy payoff analysis for long calls/puts, vertical debit spreads, straddles and strangles.
Options account shares the stock account's wallet and portfolio state.
Market depth and liquidity simulation (Step 10.8)
Deterministic five-level synthetic bid/ask depth generated from seed, instrument characteristics and simulation tick.
Bid/ask spread, displayed quantities, order counts and bid/ask imbalance.
Market-depth panels in stock and options workspaces. The options panel shows underlying-liquidity reference depth used by the options capacity model.
Stock market and limit orders consume visible price levels, with marketable limits constrained by their limit and circuit bounds.
Price-time execution priority across eligible stock orders and a shared per-instrument depth budget per simulation tick.
Partial stock fills, remaining quantity, per-fill identities, VWAP and per-fill slippage records.
Partial stock-order cancellation releases only the remaining cash/share reservation.
Options limit-order capacity is derived from underlying visible depth and remains shared across contracts on the same underlying for a simulated minute.
Persistence validation supports multiple stock fills per order and partially-filled/cancelled order states.
Market-depth modelling limitation: the displayed Level-2 ladder is synthetic deterministic liquidity, not live NSE/BSE data and not a queue of actual user-submitted resting orders. Stock execution consumes the generated levels. Options limit liquidity is allocated from underlying depth; a separate premium-level options order book is not yet modelled. Direct options market trades continue to use the existing side-aware option quote path.
Economic simulation (Step 10.9)
60-company economic universe: the 30 largest simulated companies by generated market capitalisation form the Livermore 30 primary benchmark; the remaining 30 form the extended economy. All 60 have independent financial and operating state.
Economic modes: Classic Market retains the existing procedural market-price model; Economic Simulation enables macroeconomic conditions, company fundamentals, business relationships, events, market expectations and news.
Independent controls: news pacing (Slow / Standard / Advanced), event frequency (Quiet / Normal / Active), news generation, economic price modulation, company fundamentals and supply-chain propagation.
World economy: simulated GDP growth, inflation, policy rate, liquidity, unemployment, currency index, crude oil, industrial metals, consumer demand, credit growth and economic regimes.
Company fundamentals: revenue, growth, costs, operating profit, net profit, cash, debt, interest expense, inventory, receivables, payables, capital expenditure, operating/investing/financing cash flows, assets, liabilities, shareholder equity, retained earnings, capacity, production, demand, market share, credit risk and financial health.
Business network: deterministic supplier/customer relationships with dependency share, substitutability, inventory buffers, contract strength and payment terms. Disruptions can propagate to dependent customers.
Event system: structured monetary, fiscal, corporate, industry, international, environmental and consumer developments with occurrence, announcement, effective and resolution timing.
Market integration: fundamental and expectations-based drift is passed into the existing price model as a bounded annualised stock-specific input. The original order, options, portfolio and depth engines remain shared.
Information system: event-linked news, priority labels, company financial-health table, economic calendar and event history. News pacing controls delivery density, not the underlying economy.
Scenario Lab: isolated scenario execution for policy-rate, crude-oil, supplier, demand and currency shocks. Scenario execution clones the economic state and does not mutate the primary save.
Persistence: economic state, company data, business links, events, news, calendar and impact records are serializable within the existing game snapshot and therefore use the existing IndexedDB save path. Economic state is versioned independently. Legacy snapshots without economic state are extended on restore using their saved seed, stock universe and simulation tick without altering trading records.
Modelling limitations: all 60 businesses and macro indicators are fictional synthetic educational models, not real companies, live data or investment forecasts. Event generation and financial relationships are procedural; the model does not use live news, NSE/BSE feeds, external company filings or LLM-generated facts. The initial model is intentionally simplified and should be calibrated through simulation testing before being treated as economically realistic. Supply-chain propagation is bounded to three downstream steps. Market modulation is a capped annualised stock-specific drift input, not a direct percentage price override.
Technology stack
React 19
TypeScript 7
Vite 8
Zustand 5
TradingView Lightweight Charts 5
Dexie 4 (IndexedDB persistence)
Vitest 5
Oxlint
Getting started
Requirements:
Node.js version compatible with Vite 8.
npm.
Install dependencies:
```bash
npm install
```
Start the development server:
```bash
npm run dev
```
Run the production build:
```bash
npm run build
```
Run tests:
```bash
npm test
```
Run lint:
```bash
npm run lint
```
Type-check the application:
```bash
npx tsc -p tsconfig.app.json --noEmit
```
Project structure
```text
src/
  app/
    designTokens.ts
  components/
    economy/          # economic dashboard, news, financial health, calendar and scenario lab
    dashboard/
      ChartPanel.tsx
      InteractiveCandlestickChart.tsx
      MarketAnalyticsPanel.tsx
    layout/
      Sidebar.tsx
      TopBar.tsx
    portfolio/
      PortfolioWorkspace.tsx
    trading/
      TradingWorkspace.tsx
  engine/
    economy/         # macroeconomy, company fundamentals, networks, events, impact and scenarios
    market/          # generators, prices, candles, circuits, history, volume and depth
    options/         # contracts, chains, pricing, valuation, Greeks, expiry
    trading/         # wallet, orders, depth-aware executions, portfolio, automation, options risk
    controller.ts    # simulation and order orchestration
    persistence.ts
    state.ts
    step.ts
  features/
    dashboard/       # selectors, analytics, chart indicators and layout store
    portfolio/       # portfolio analytics
    simulation/      # Zustand controller store and UI actions
  persistence/       # IndexedDB save store and autosave
  pages/
    WorkspacePage.tsx
tests/
```
The engine is intentionally kept separate from React and browser APIs. UI components call controller/store actions; they do not mutate portfolio or order records directly.
Architecture principles
Engine is the source of truth. UI displays controller state and submits requests through controller functions.
Integer paise accounting. Trading and wallet monetary values are represented as integer paise; convert to rupees only for display.
Deterministic simulation. Seeded state and explicit simulation ticks make behaviour reproducible and testable.
No fabricated market history. Historical charts and performance analytics use recorded candles, fills and persisted snapshots where available.
Order acceptance is not execution. Pending orders remain pending until processed by the market engine.
Shared account model. Stock and options functionality share the controller wallet/portfolio architecture.
Serializable state. Keep engine state suitable for save/restore and future server-side execution.
Investor profiles and starting virtual capital
Profile	Starting capital
Beginner	₹1,00,000
Intermediate	₹5,00,000
Standard	₹10,00,000
Advanced	₹25,00,000
Master	₹1,00,00,000
Institutional	₹5,00,00,000
The current demo simulation controller initializes with the Beginner profile. Profile selection and multiple independently persisted game profiles remain planned product work.
Development roadmap
Milestone	Scope	Status
Steps 1–5	Market, trading and options foundations	Complete
Step 6	Options order execution improvements	Complete
Step 7	Options realism and risk	Complete
Step 8	Integration and reliability	Complete
Step 9	Persistence and save system	Complete
Step 10.1	Application foundation and shell	Complete
Step 10.2	Dashboard state and simulation integration	Complete
Step 10.3	Real market analytics	Complete
Step 10.4	Interactive chart workspace	Complete
Step 10.5	Portfolio and trading intelligence	Complete
Step 10.6	Trading terminal and execution experience	Complete
Step 10.7	Options trading terminal	Complete
Step 10.8	Market depth, order book and liquidity simulation	Complete
Step 10.6 breakdown
10.6.1 — Unified trading workspace: searchable watchlist, selected instrument, quote and chart.
10.6.2 — Advanced stock order ticket: buy/sell, market/limit, quantity and order preview.
10.6.3 — Order management: pending orders, cancellation and completed execution ledger.
10.6.4 — Trading tools: OCO stop-loss/take-profit protection and keyboard shortcuts.
10.6.5 — Terminal integration: workspace routing, responsive layout, simulation-store actions and integration tests.
Step 10.7 breakdown
10.7.1 — Options market workspace and chain.
10.7.2 — Advanced options order ticket.
10.7.3 — Positions and order management.
10.7.4 — Strategy payoff builder and expiry analysis.
10.7.5 — Shared account, margin, chart and integration coverage.
Step 10.9	Economic simulation and intelligent market events	Complete
Step 10.8 breakdown
10.8.1 — Deterministic multi-level market depth engine.
10.8.2 — Bid/ask depth ladder and imbalance visualisation.
10.8.3 — Depth consumption, spread and slippage calculations.
10.8.4 — Price-time priority, partial fills and remaining-order handling.
10.8.5 — Stock/options liquidity integration and persistence validation.
Step 10.9 breakdown
10.9.1 — Simulation profiles, modes and economic settings.
10.9.2 — World economy, macroeconomic indicators and regimes.
10.9.3 — 60-company fundamentals and financial health.
10.9.4 — Supplier/customer network and supply-chain propagation.
10.9.5 — Structured events, policies, corporate decisions and lifecycle.
10.9.6 — Fundamental impact, expectations and stock-specific price modulation.
10.9.7 — News, economic calendar, company reporting and alerts.
10.9.8 — Snapshot persistence, performance controls, causal attribution and isolated scenario execution.
Step 10.10 — Advanced automation and trading strategies (In progress)
Step 10.10 implementation notes
Advanced stock automation: deterministic conditional-entry and scheduled-exit rule evaluation; bracket protection helper built on the existing OCO reservation model; strategy-created stock orders are submitted through the controller and executed by the existing depth-aware stock engine.
Strategy builder: composable AND/OR condition groups for price, daily change, RSI(14), EMA(20/50) and MACD histogram; fixed-quantity or available-cash sizing; cooldowns and per-strategy monitoring events. Indicator values are derived from recorded market closes.
Portfolio risk controls: configurable daily-loss, portfolio-exposure, per-trade allocation, open-position and open-order limits. New stock and options entries are gated when enabled. Risk equity includes marked long-option assets and short-option liabilities; gross exposure includes marked stock and option positions. Risk controls are disabled by default until the user enables them.
Transaction charges: configurable equity/options brokerage, STT, exchange, SEBI, GST and stamp-duty assumptions. Equity and option fees are charged on execution and recorded in a paise-denominated ledger. Option limit orders reserve estimated charges alongside BUY premium, SHORT margin or SELL-side close fees, and release/rebuild those reserves as fills occur. Rates are modelling assumptions; the default fee schedule is disabled until enabled in the Trading terminal.
Historical equity: a combined stock/options equity snapshot is recorded for each processed simulation minute. Long options contribute positive marked value and short options contribute a marked liability. Drawdown is calculated from the running equity peak.
Options liquidity: each option contract has a deterministic premium-level five-level bid/ask ladder. Contract orders consume their own shared depth and support partial fills, limit-price constraints and adverse slippage. This replaces the previous underlying-depth capacity proxy for option limit orders.
Multi-leg options: coordinated strategy plans submit their legs through the existing options order controller. The Options workspace builds and submits supported multi-leg strategies, displays per-leg fills, and provides explicit cancel-remaining and unwind-filled-exposure recovery actions. Recovery records flattened lots by leg so a retry does not deliberately close the same recovered quantity twice. Legs are separate limit orders, not atomic exchange combo orders.
Monitoring UI: the Trading terminal includes a multi-condition strategy builder with AND/OR logic, strategy editing and enable/pause controls, conditional-entry and scheduled-exit creation/cancellation, editable risk limits and charge assumptions, combined equity summary and strategy execution journal.
Implementation caveats: option strategy legs are independently matched and can become unbalanced; recovery is explicit and user-initiated. Automatic recovery is not guaranteed when a contract has expired, a close cannot be funded, or the market quote is unavailable; such cases remain recovery-required for manual handling. Option charge reservations are estimates based on the order limit and current executable reference; fee configuration changes while an order is working may require cancel-and-replace to guarantee the new assumptions. All rates, depth and executions remain synthetic simulation assumptions, not live exchange data.
10.10.1 — Automation engine audit and hardening: validate restored rule books, OCO integrity, trigger metadata and market snapshots.
10.10.2 — Advanced stock automation: bracket orders, conditional entries, trailing protection, time-based rules and lifecycle handling.
10.10.3 — Strategy builder: composable price/indicator conditions, AND/OR groups, sizing, entry/exit logic and deterministic evaluation.
10.10.4 — Options strategy automation: multi-leg entry/exit, position protection, expiry-aware exits and partial-execution recovery.
10.10.5 — Portfolio risk controls: daily loss, exposure, per-trade allocation, position limits and automatic trading halt.
10.10.6 — Strategy monitoring: active rules, trigger/execution history, performance, pause/resume and cancellation.
10.10.7 — Transaction charges: configurable brokerage, STT, exchange charges, GST, SEBI charges and stamp duty assumptions.
10.10.8 — Historical portfolio performance: persisted equity snapshots with stock and options marks, realised/unrealised P&L and combined drawdown.
10.10.9 — Premium-level options liquidity: dedicated synthetic option bid/ask depth, depth consumption, partial fills and slippage.
10.10.10 — Full integration and regression verification across automation, stock/options execution, charges, snapshots, persistence and economic simulation.
Verification status for final 10.10 integration candidate: application TypeScript project build and complete test-source type-check pass in the inspection environment. New focused tests cover option exposure in risk calculations, option transaction-charge reservations and explicit multi-leg recovery. Vitest, Oxlint and Vite production build must be run on the user's Windows environment because the inspection copy of node_modules contains Windows-only native bindings.
Verification workflow
Run these from the project root after a development increment (replace the focused test path as appropriate):
```powershell
npx tsc -p tsconfig.app.json --noEmit
npm test -- tests/economy.test.ts
npm test -- tests/market-depth.test.ts
npm test
npm run lint
npm run build
```
A successful build may still report a Vite chunk-size advisory if the main JavaScript bundle exceeds the configured warning threshold. Treat it as a performance optimisation task, not as a failed build.
Current known follow-up work
Code-split heavier workspaces and charting features to reduce the main JavaScript bundle.
Step 10.10 final acceptance: run the complete Windows test suite, lint and production build; then manually verify strategy creation/edit/pause, conditional-entry and scheduled-exit cancellation, multi-leg submission/recovery, fee reservation/deduction, options risk exposure and save/restore.
Complete user authentication and multiple independent game profiles (Step 10.11).
Extend the synthetic depth model with participant types, hidden liquidity and queue depletion/replenishment if later simulation requirements justify the added complexity.
---
Step 10.11 — Accounts and independent game profiles
Included in this increment (10.11.1–10.11.6)
Supabase Auth registration, password login, logout, email confirmation and password recovery.
Account metadata table with row-level security, created by a Supabase Auth trigger.
Multiple independent game profiles per authenticated account.
Existing investor levels and starting capital tiers are reused without changing their values.
Each game profile receives its own deterministic seed, wallet, portfolio, stock/options positions, orders, strategies, economic state and save snapshot.
Local IndexedDB saves are scoped by authenticated owner ID and game profile ID.
Debounced profile autosave and save-before-switch/sign-out.
Each legacy IndexedDB save slot is retained as its own profile under a reserved local legacy owner; saves are not silently assigned to a newly signed-in account.
Supabase setup
Create a Supabase project.
In the Supabase SQL editor, run `supabase/migrations/202612110001_account_profiles.sql`.
Copy `.env.example` to `.env.local`.
Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the project URL and publishable/anon key.
In Supabase Authentication settings, configure the site URL and redirect URLs for your local and production app origins.
Run `npm install` to install the Supabase JavaScript client and update `package-lock.json`.
Restart the Vite development server.
Never put a Supabase service-role key in a `VITE_` variable or browser code.
Persistence boundary
10.11.1–10.11.6 introduce authentication and profile-scoped local persistence. Simulation snapshots remain in IndexedDB. Cross-device cloud backup and synchronization are deliberately deferred to 10.11.7. Importing old local save slots into a signed-in account is deferred to 10.11.8; the database upgrade preserves those saves without silently changing ownership.
Verification
Run:
```powershell
npx tsc -p tsconfig.app.json --noEmit
npm test
npm run lint
npm run build
```
The first local run requires `npm install` after adding the Supabase dependency.