# Livermore

Livermore is a deterministic, Indian-market-inspired stock and options trading simulation. It combines a pure TypeScript market/trading engine with a React-based analytical terminal.

The project is a simulation, not a brokerage connection. All prices, orders, fills, balances and positions are generated or maintained by the local simulation engine.

## Product direction

Livermore is designed to feel like an institutional market-analysis environment first and a trading simulator second.

Visual direction:
- Institutional trading terminal + minimalist fintech + advanced analytics.
- Palette: black `#000000`, midnight `#0B132B`, navy `#1C2541`, steel blue `#3A506B`, teal `#5BC0BE`.
- Semantic colours: positive `#35D07F`, negative `#FF647C`, warning `#F6BD60`.
- Minimal and Detailed dashboard modes.
- No neon, glow or futuristic visual treatment.

## Current capabilities

### Market simulation
- Deterministic seeded market and company generation.
- 30 simulated companies and the equal-weighted Livermore 30 benchmark.
- Simulated Indian market sessions and market clock.
- Price generation, market context, circuit limits and minute-volume generation.
- Recorded OHLCV market candles and market history.

### Market discovery and analytics
- Market breadth and sector performance.
- Company market board, gainers, decliners and most-active lists.
- Company details and instrument selection.
- Market benchmark and analytics panels based on engine data.

### Interactive chart workspace
- Candlestick and volume charts using TradingView Lightweight Charts 5.3.
- 1m, 5m, 15m, 1h and daily intervals.
- SMA, EMA, VWAP, Bollinger Bands, RSI and MACD.
- Crosshair, zoom, pan, chart resizing and full-screen chart view.
- Multiple configurable chart panels and saved dashboard layout preferences.

### Portfolio and trading intelligence
- Account cash, reserved cash, holdings, average cost and portfolio P&L.
- Stock orders, execution ledger and order status.
- Sector allocation, portfolio performance reconstruction and risk analytics.
- Trade markers on the relevant stock chart.
- Open options positions, options orders, theoretical marks and supported Greeks/margin information.
- Historical stock equity reconstruction from actual fills and recorded candles. Historical options equity is not fabricated where historical options marks were not persisted.

### Trading terminal (Step 10.6)
- Searchable market watchlist with simulated prices and daily movement.
- Selected-instrument quote and candlestick chart.
- Stock buy/sell order ticket with market and limit orders.
- Quantity and limit-price validation plus estimated gross-notional preview.
- Pending stock order list and cancellation.
- Completed execution ledger with execution time, quantity, price and notional.
- Stop-loss / take-profit OCO protection for an existing stock holding.
- Keyboard shortcuts: `Ctrl+B` for Buy and `Ctrl+S` for Sell.
- Existing application command palette shortcut: `Ctrl+K`.
- Existing simulation clock, play/pause and speed controls.

**Execution behaviour:** placing an order adds it to the engine order book. The UI reports acceptance, not a fill. The simulation engine determines if and when a pending order executes on a subsequent market-processing tick.

**Charges limitation:** the current stock execution engine does not model brokerage, STT, GST or exchange fees. The order preview therefore shows gross notional and explicitly excludes those charges; it does not invent a zero-fee claim.

**Options limitation:** the engine supports options positions, orders and risk/margin processing. The Step 10.6 terminal ticket currently provides the stock order-entry workflow; options order entry remains in the Options workspace/engine workflow and is not represented as a stock order.

## Technology stack

- React 19
- TypeScript 7
- Vite 8
- Zustand 5
- TradingView Lightweight Charts 5
- Dexie 4 (IndexedDB persistence)
- Vitest 5
- Oxlint

## Getting started

Requirements:
- Node.js version compatible with Vite 8.
- npm.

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

## Project structure

```text
src/
  app/
    designTokens.ts
  components/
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
    market/          # generators, prices, candles, circuits, history, volume
    options/         # contracts, chains, pricing, valuation, Greeks, expiry
    trading/         # wallet, orders, executions, portfolio, automation, options risk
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

## Architecture principles

1. **Engine is the source of truth.** UI displays controller state and submits requests through controller functions.
2. **Integer paise accounting.** Trading and wallet monetary values are represented as integer paise; convert to rupees only for display.
3. **Deterministic simulation.** Seeded state and explicit simulation ticks make behaviour reproducible and testable.
4. **No fabricated market history.** Historical charts and performance analytics use recorded candles, fills and persisted snapshots where available.
5. **Order acceptance is not execution.** Pending orders remain pending until processed by the market engine.
6. **Shared account model.** Stock and options functionality share the controller wallet/portfolio architecture.
7. **Serializable state.** Keep engine state suitable for save/restore and future server-side execution.

## Investor profiles and starting virtual capital

| Profile | Starting capital |
|---|---:|
| Beginner | ₹1,00,000 |
| Intermediate | ₹5,00,000 |
| Standard | ₹10,00,000 |
| Advanced | ₹25,00,000 |
| Master | ₹1,00,00,000 |
| Institutional | ₹5,00,00,000 |

The current demo simulation controller initializes with the Beginner profile. Profile selection and multiple independently persisted game profiles remain planned product work.

## Development roadmap

| Milestone | Scope | Status |
|---|---|---|
| Steps 1–5 | Market, trading and options foundations | Complete |
| Step 6 | Options order execution improvements | Complete |
| Step 7 | Options realism and risk | Complete |
| Step 8 | Integration and reliability | Complete |
| Step 9 | Persistence and save system | Complete |
| Step 10.1 | Application foundation and shell | Complete |
| Step 10.2 | Dashboard state and simulation integration | Complete |
| Step 10.3 | Real market analytics | Complete |
| Step 10.4 | Interactive chart workspace | Complete |
| Step 10.5 | Portfolio and trading intelligence | Complete |
| Step 10.6 | Trading terminal and execution experience | Implemented; verification pending |

### Step 10.6 breakdown

- 10.6.1 — Unified trading workspace: searchable watchlist, selected instrument, quote and chart.
- 10.6.2 — Advanced stock order ticket: buy/sell, market/limit, quantity and order preview.
- 10.6.3 — Order management: pending orders, cancellation and completed execution ledger.
- 10.6.4 — Trading tools: OCO stop-loss/take-profit protection and keyboard shortcuts.
- 10.6.5 — Terminal integration: workspace routing, responsive layout, simulation-store actions and integration tests.

## Verification workflow

Run these from the project root after a development increment:

```powershell
npx tsc -p tsconfig.app.json --noEmit
npm test -- tests/tradingWorkspace.test.ts
npm test
npm run lint
npm run build
```

A successful build may still report a Vite chunk-size advisory if the main JavaScript bundle exceeds the configured warning threshold. Treat it as a performance optimisation task, not as a failed build.

## Current known follow-up work

- Code-split heavier workspaces and charting features to reduce the main JavaScript bundle.
- Add persisted portfolio equity snapshots, including options valuation snapshots, for complete historical combined-equity reporting.
- Implement a dedicated options order-entry ticket in the trading terminal.
- Add explicit fee/charge modelling before presenting all-in trade cost previews.
- Complete user authentication and multiple independent game profiles.
- Continue end-to-end UI testing for order lifecycle, automation and persistence.
