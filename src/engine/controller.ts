import type { GameState } from './state'
import type { StockId } from './market/candles'
import { advanceMinutes as advanceGameMinutes } from './step'
import { marketPhase, tickToParts, type Tick } from './clock'
import { hashSeed, hashToUnit } from './rng'
import { generateMarketDepth } from './market/depth'
import { circuitLimits } from './market/circuits'
import {
  createMarketHistory,
  recordMarketSnapshot,
  type MarketHistory,
} from './market/history'
import {
  createTradingAccount,
  placeTradingOrder,
  cancelTradingOrder,
  processTradingOrders,
  addTradingAutomationRule,
  addTradingOcoPair,
  cancelTradingAutomationRule,
  processTradingAutomations,
  type ExecutionRequest,
  type TradingAccount,
} from './trading/execution'
import type { AutomationRule, StopLossRule, TakeProfitRule } from './trading/automation'
import { createWallet } from './trading/wallet'
import { createPortfolio } from './trading/portfolio'
import {
  createOptionsTradingAccount,
  processOptionExpiries,
  type OptionsTradingAccount,
  type UnderlyingSettlementPrice,
} from './trading/optionsExecution'
import {
  manageOptionsMargin,
  type ManagedOptionsTradingAccount,
} from './trading/optionsMarginManager'
import {
  processOptionsForcedSquareOff,
  type SquareOffManagedAccount,
} from './trading/optionsSquareOff'
import { calculateOptionsRisk, type OptionsRiskConfig, type RiskPosition, type UnderlyingRiskMarket } from './trading/optionsRisk'
import { revalueOptionsMargin, type OptionPositionMark } from './trading/optionsMargin'
import { priceOptionContract } from './options/market'
import { consumeOptionDepth, executeOptionDepth, generateOptionDepth, type OptionDepthSnapshot } from './options/depth'
import type { OptionContract } from './options/contracts'
import { executeOptionTrade, type OptionTradeAction } from './trading/optionsTrading'
import { releaseReservedCash, reserveCash } from './trading/wallet'
import type { OptionSettlementStyle } from './options/settlement'
import {
  createAdvancedTradingState,
  type AdvancedTradingState,
} from './trading/advancedTradingState'
import { DEFAULT_RISK_CONTROL_CONFIG, validateRiskControlConfig, type RiskControlConfig } from './trading/riskControls'
import { DEFAULT_TRANSACTION_CHARGE_CONFIG, validateTransactionChargeConfig, type TransactionChargeConfig } from './trading/charges'
import { validateStrategy, type StrategyDefinition } from './trading/strategy'
import { appendEquitySnapshot, createEquitySnapshot } from './trading/equitySnapshots'
import { evaluateRiskControls } from './trading/riskControls'
import { applyTransactionCharges, calculateTransactionCharges } from './trading/charges'
import { calculateStrategyIndicators, evaluateStrategy, type StrategyMarketContext } from './trading/strategy'
import { evaluateAdvancedAutomation } from './trading/advancedAutomation'
import { appendStrategyMonitorEvent } from './trading/strategyMonitoring'
import type { ConditionalEntryRule, ScheduledExitRule } from './trading/advancedAutomation'
import {
  attachOptionStrategyOrder,
  markOptionStrategyLegTerminal,
  recordOptionStrategyLegFill,
  type OptionStrategyPlan,
} from './trading/optionsStrategyAutomation'

export type SimulationSpeed = 1 | 5 | 20 | 100

export const SIMULATION_SPEEDS: readonly SimulationSpeed[] = [1, 5, 20, 100]

/**
 * Controller-level options settings. The default rate is a modelling input,
 * not a claim about a live Indian risk-free benchmark.
 */
export interface ControllerOptionsConfig {
  riskFreeRate: number
  riskConfig?: OptionsRiskConfig
}

export const DEFAULT_CONTROLLER_OPTIONS_CONFIG: ControllerOptionsConfig = {
  riskFreeRate: 0.06,
}

export interface ControllerOptionTradeRequest {
  tradeId: string
  action: OptionTradeAction
  contract: OptionContract
  lots: number
  /** Optional controller-only execution premium override for limit-order fills. */
  executionPremiumPaise?: number
  /** Optional source order/fill metadata for limit-order executions. */
  orderId?: string
  fillId?: string
  referencePremiumPaise?: number
  slippagePaise?: number
  /** Required for close-long/close-short. */
  positionId?: string
}

export type ControllerOptionOrderSide = 'buy' | 'sell' | 'short'
export type ControllerOptionOrderStatus = 'pending' | 'partially-filled' | 'filled' | 'cancelled' | 'rejected'

function isOpenOptionOrderStatus(status: ControllerOptionOrderStatus): boolean {
  return status === 'pending' || status === 'partially-filled'
}

export interface ControllerOptionOrderFill {
  fillId: string
  lots: number
  quantity: number
  premiumPaise: number
  notionalPaise: number
  executedAtTick: number
  /** Theoretical option premium before execution slippage. */
  referencePremiumPaise?: number
  /** Adverse execution difference from the reference premium. */
  slippagePaise?: number
}

export interface ControllerOptionOrder {
  id: string
  side: ControllerOptionOrderSide
  contract: OptionContract
  /** Original requested lot quantity. */
  lots: number
  /** Cumulative lots already executed. */
  filledLots: number
  /** Lots still open for execution; equals lots - filledLots. */
  remainingLots: number
  /** Immutable execution records, in execution order. */
  fills: ControllerOptionOrderFill[]
  limitPricePaise: number
  positionId?: string
  createdAt: number
  status: ControllerOptionOrderStatus
  filledAt?: number
  fillPricePaise?: number
  rejectionReason?: string
}

export interface SimulationControllerState {
  game: GameState
  history: MarketHistory
  tradingAccount: TradingAccount
  /** Present only after options have been attached to this game profile. */
  optionsAccount?: SquareOffManagedAccount
  optionsConfig?: ControllerOptionsConfig
  /** Pending and historical option limit orders for this game profile. */
  optionOrders?: ControllerOptionOrder[]
  /** Buy premium and SELL-side fee reservations, keyed by option order ID. */
  reservedOptionCashByOrder?: Record<string, number>
  /** Pending short margin plus estimated transaction-charge reservations, keyed by option order ID. */
  reservedOptionMarginByOrder?: Record<string, number>
  /** Step 10.10 strategy, risk, charge and equity records. */
  advancedTrading?: AdvancedTradingState
  isPlaying: boolean
  speed: SimulationSpeed
}

/** Convert a displayed market price in rupees to integer paise. */
function rupeesToPaise(priceRupees: number): number {
  const pricePaise = Math.round(priceRupees * 100)
  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0) {
    throw new RangeError('Market price cannot be converted to valid paise')
  }
  return pricePaise
}

function toSquareOffAccount(account: OptionsTradingAccount): SquareOffManagedAccount {
  const managed = account as Partial<ManagedOptionsTradingAccount> & Partial<SquareOffManagedAccount>
  return {
    ...account,
    marginEvents: managed.marginEvents ?? [],
    lastMarginStatus: managed.lastMarginStatus ?? null,
    forcedSquareOffEvents: managed.forcedSquareOffEvents ?? [],
  }
}

function syncTradingAccount(
  state: SimulationControllerState,
  tradingAccount: TradingAccount,
): Pick<SimulationControllerState, 'tradingAccount' | 'optionsAccount'> {
  if (!state.optionsAccount) return { tradingAccount }
  return {
    tradingAccount,
    optionsAccount: {
      ...state.optionsAccount,
      ...tradingAccount,
      optionPositions: state.optionsAccount.optionPositions,
      optionSettlements: state.optionsAccount.optionSettlements,
      settlementStyle: state.optionsAccount.settlementStyle,
      settledOptionPositionIds: state.optionsAccount.settledOptionPositionIds,
      optionRealisedPnlPaise: state.optionsAccount.optionRealisedPnlPaise,
      optionTradeLedger: state.optionsAccount.optionTradeLedger,
      marginEvents: state.optionsAccount.marginEvents,
      lastMarginStatus: state.optionsAccount.lastMarginStatus,
      forcedSquareOffEvents: state.optionsAccount.forcedSquareOffEvents,
    },
  }
}

export function getControllerRiskContext(
  state: SimulationControllerState,
  proposedTradeNotionalPaise: number,
) {
  const stockMarketValuePaise = Object.values(state.tradingAccount.portfolio.holdings).reduce((sum, holding) => {
    const quote = state.game.quotes.find((item) => item.stockId === holding.stockId)
    if (!quote) return sum
    return sum + holding.quantity * rupeesToPaise(quote.price)
  }, 0)
  let optionMarketValuePaise = 0
  let optionGrossExposurePaise = 0
  for (const position of state.optionsAccount?.optionPositions ?? []) {
    if (position.status !== 'open') continue
    const quote = getControllerOptionQuote(state, position.contract)
    if (quote.status !== 'active') continue
    const quantity = position.lots * position.contract.lotSize
    const marketValue = quantity * quote.premiumPaise
    if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(marketValue)) {
      throw new RangeError(`Option exposure exceeds safe integer limits: ${position.positionId}`)
    }
    optionGrossExposurePaise += marketValue
    optionMarketValuePaise += position.side === 'long' ? marketValue : -marketValue
    if (!Number.isSafeInteger(optionGrossExposurePaise) || !Number.isSafeInteger(optionMarketValuePaise)) {
      throw new RangeError('Combined option exposure exceeds safe integer limits')
    }
  }
  const equityPaise = state.tradingAccount.wallet.cashBalancePaise + stockMarketValuePaise + optionMarketValuePaise
  if (!Number.isSafeInteger(equityPaise) || equityPaise <= 0) throw new RangeError('Portfolio equity must be a positive safe integer')
  const dayIndex = tickToParts(state.game.tick).dayIndex
  const daySnapshots = (state.advancedTrading?.equitySnapshots ?? []).filter((snapshot) => tickToParts(snapshot.tick).dayIndex === dayIndex)
  const dailyPnlPaise = daySnapshots.length
    ? daySnapshots[daySnapshots.length - 1].equityPaise - daySnapshots[0].equityPaise
    : 0
  const openPositions = Object.values(state.tradingAccount.portfolio.holdings).filter((holding) => holding.quantity > 0).length
    + (state.optionsAccount?.optionPositions ?? []).filter((position) => position.status === 'open').length
  const openOrders = state.tradingAccount.orders.filter((order) => order.status === 'pending' || order.status === 'partially-filled').length
    + (state.optionOrders ?? []).filter((order) => order.status === 'pending' || order.status === 'partially-filled').length
  return {
    equityPaise,
    dailyPnlPaise,
    currentExposurePaise: stockMarketValuePaise + optionGrossExposurePaise,
    proposedTradeNotionalPaise,
    openPositions,
    openOrders,
  }
}

export function createSimulationController(
  game: GameState,
  history: MarketHistory = createMarketHistory(),
  tradingAccount: TradingAccount = createTradingAccount(
    createWallet('beginner'),
    createPortfolio(),
  ),
): SimulationControllerState {
  const advancedTrading = createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  const accountWithCharges = { ...tradingAccount, chargeConfig: advancedTrading.chargeConfig, chargeLedger: tradingAccount.chargeLedger ?? [], reservedChargesByOrder: tradingAccount.reservedChargesByOrder ?? {} }
  return {
    game,
    history,
    tradingAccount: accountWithCharges,
    advancedTrading,
    isPlaying: false,
    speed: 1,
  }
}

/**
 * Attach options to a controller. The stock account remains the canonical
 * account for shared cash, holdings, stock orders and stock trade history.
 */
export function attachControllerOptionsAccount(
  state: SimulationControllerState,
  optionsAccount: OptionsTradingAccount,
  config: ControllerOptionsConfig = DEFAULT_CONTROLLER_OPTIONS_CONFIG,
): SimulationControllerState {
  if (!Number.isFinite(config.riskFreeRate) || config.riskFreeRate < 0) {
    throw new RangeError('Options risk-free rate must be non-negative and finite')
  }
  return {
    ...state,
    optionsAccount: {
      ...toSquareOffAccount(optionsAccount),
      ...state.tradingAccount,
      optionPositions: optionsAccount.optionPositions,
      optionSettlements: optionsAccount.optionSettlements,
      settlementStyle: optionsAccount.settlementStyle,
      settledOptionPositionIds: optionsAccount.settledOptionPositionIds,
      optionRealisedPnlPaise: optionsAccount.optionRealisedPnlPaise,
      optionTradeLedger: optionsAccount.optionTradeLedger,
      marginEvents: (optionsAccount as Partial<ManagedOptionsTradingAccount>).marginEvents ?? [],
      lastMarginStatus: (optionsAccount as Partial<ManagedOptionsTradingAccount>).lastMarginStatus ?? null,
      forcedSquareOffEvents: (optionsAccount as Partial<SquareOffManagedAccount>).forcedSquareOffEvents ?? [],
    },
    optionsConfig: { ...config },
  }
}

/** Create and attach an empty options account sharing the controller wallet. */
export function enableControllerOptions(
  state: SimulationControllerState,
  settlementStyle: OptionSettlementStyle = 'cash',
  config: ControllerOptionsConfig = DEFAULT_CONTROLLER_OPTIONS_CONFIG,
): SimulationControllerState {
  const account = createOptionsTradingAccount(
    state.tradingAccount.wallet,
    state.tradingAccount.portfolio,
    settlementStyle,
  )
  return attachControllerOptionsAccount(state, account, config)
}

export function placeControllerOrder(
  state: SimulationControllerState,
  request: ExecutionRequest,
  orderId: string,
): SimulationControllerState {
  const quote = state.game.quotes.find((item) => item.stockId === request.stockId)
  const stock = state.game.stocks.find((item) => item.id === request.stockId)
  if (!quote || !stock) throw new Error(`Stock not found: ${String(request.stockId)}`)

  const currentPricePaise = rupeesToPaise(quote.price)
  const upperCircuit = circuitLimits(quote.prevClose, stock.circuitBand, stock.tickSize).upper
  if (request.side === 'buy') {
    const advanced = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
    const sizingPrice = request.type === 'limit' ? request.limitPricePaise! : rupeesToPaise(upperCircuit)
    const proposedNotional = sizingPrice * request.quantity
    if (!Number.isSafeInteger(proposedNotional)) throw new RangeError('Proposed trade value exceeds safe integer limits')
    const decision = evaluateRiskControls(advanced.riskConfig, getControllerRiskContext(state, proposedNotional))
    if (!decision.allowed) throw new Error(`Risk controls blocked this BUY: ${decision.reasons.join('; ')}`)
  }
  const tradingAccount = placeTradingOrder(
    state.tradingAccount,
    request,
    {
      stockId: quote.stockId,
      pricePaise: currentPricePaise,
      maxBuyPricePaise: rupeesToPaise(upperCircuit),
    },
    state.game.tick,
    orderId,
  )
  return { ...state, ...syncTradingAccount(state, tradingAccount) }
}

export function cancelControllerOrder(
  state: SimulationControllerState,
  orderId: string,
): SimulationControllerState {
  const tradingAccount = cancelTradingOrder(state.tradingAccount, orderId)
  return { ...state, ...syncTradingAccount(state, tradingAccount) }
}

export function addControllerAutomationRule(
  state: SimulationControllerState,
  rule: AutomationRule,
): SimulationControllerState {
  if (!state.game.stocks.some((stock) => stock.id === rule.stockId)) {
    throw new Error(`Stock not found: ${String(rule.stockId)}`)
  }
  const tradingAccount = addTradingAutomationRule(state.tradingAccount, rule)
  return { ...state, ...syncTradingAccount(state, tradingAccount) }
}

export function addControllerOcoPair(
  state: SimulationControllerState,
  stopLossRule: StopLossRule,
  takeProfitRule: TakeProfitRule,
  groupId: string,
): SimulationControllerState {
  if (!state.game.stocks.some((stock) => stock.id === stopLossRule.stockId)) {
    throw new Error(`Stock not found: ${String(stopLossRule.stockId)}`)
  }
  if (!state.game.stocks.some((stock) => stock.id === takeProfitRule.stockId)) {
    throw new Error(`Stock not found: ${String(takeProfitRule.stockId)}`)
  }
  const tradingAccount = addTradingOcoPair(
    state.tradingAccount, stopLossRule, takeProfitRule, groupId,
  )
  return { ...state, ...syncTradingAccount(state, tradingAccount) }
}

export function cancelControllerAutomationRule(
  state: SimulationControllerState,
  ruleId: string,
): SimulationControllerState {
  const tradingAccount = cancelTradingAutomationRule(state.tradingAccount, ruleId)
  return { ...state, ...syncTradingAccount(state, tradingAccount) }
}

/** Build a simulated mid, bid and ask quote from the current market inputs. */
function getControllerOptionQuote(
  state: SimulationControllerState,
  contract: OptionContract,
): { premiumPaise: number; bidPricePaise: number | null; askPricePaise: number | null; spreadPaise: number | null; timeToExpiryYears: number; status: 'active' | 'expired' } {
  const stock = state.game.stocks.find((item) => item.id === contract.underlyingStockId)
  const quote = state.game.quotes.find((item) => item.stockId === contract.underlyingStockId)
  if (!stock || !quote) {
    throw new Error(`Underlying stock not found: ${String(contract.underlyingStockId)}`)
  }
  const config = state.optionsConfig ?? DEFAULT_CONTROLLER_OPTIONS_CONFIG
  const marketQuote = priceOptionContract(contract, {
    underlyingPricePaise: rupeesToPaise(quote.price),
    annualizedVolatility: stock.annualVol,
    riskFreeRate: config.riskFreeRate,
  }, state.game.tick)
  if (marketQuote.status !== 'active') {
    return { premiumPaise: 0, bidPricePaise: null, askPricePaise: null, spreadPaise: null, timeToExpiryYears: marketQuote.timeToExpiryYears, status: 'expired' }
  }
  return {
    premiumPaise: marketQuote.midPricePaise,
    bidPricePaise: marketQuote.bidPricePaise,
    askPricePaise: marketQuote.askPricePaise,
    spreadPaise: marketQuote.spreadPaise,
    timeToExpiryYears: marketQuote.timeToExpiryYears,
    status: 'active',
  }
}

/**
 * Execute an option trade at the side-aware simulated bid or ask.
 * Options must first be enabled with enableControllerOptions(). Short opening
 * margin is estimated from the whole post-trade portfolio and then revalued.
 */
export function placeControllerOptionTrade(
  state: SimulationControllerState,
  request: ControllerOptionTradeRequest,
): SimulationControllerState {
  if (!state.optionsAccount) {
    throw new Error('Options are not enabled for this simulation controller')
  }
  const config = state.optionsConfig ?? DEFAULT_CONTROLLER_OPTIONS_CONFIG
  const account = state.optionsAccount
  const quote = getControllerOptionQuote(state, request.contract)
  const sideAwareQuotePaise = request.action === 'open-long' || request.action === 'close-short'
    ? quote.askPricePaise
    : quote.bidPricePaise
  if (sideAwareQuotePaise === null) throw new Error('Executable option quote is unavailable')
  const executionPremiumPaise = request.executionPremiumPaise ?? sideAwareQuotePaise
  if (!Number.isSafeInteger(executionPremiumPaise) || executionPremiumPaise <= 0) {
    throw new RangeError('Execution premium must be a positive safe integer')
  }
  if (request.action === 'open-long' || request.action === 'open-short') {
    const quantity = request.lots * request.contract.lotSize
    const riskNotional = request.action === 'open-short'
      ? quantity * rupeesToPaise(state.game.quotes.find((item) => item.stockId === request.contract.underlyingStockId)!.price)
      : quantity * executionPremiumPaise
    if (!Number.isSafeInteger(riskNotional)) throw new RangeError('Option risk notional exceeds safe integer limits')
    const advanced = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
    const decision = evaluateRiskControls(advanced.riskConfig, getControllerRiskContext(state, riskNotional))
    if (!decision.allowed) throw new Error(`Risk controls blocked this option entry: ${decision.reasons.join('; ')}`)
  }
  const executionQuote = {
    contractId: request.contract.id,
    premiumPaise: executionPremiumPaise,
    observedAtTick: state.game.tick,
    status: quote.status,
  } as const

  let workingAccount: OptionsTradingAccount = account
  if (request.action === 'close-short') {
    const target = account.optionPositions.find((item) => item.positionId === request.positionId)
    if (!target || target.status !== 'open' || target.side !== 'short') {
      throw new Error(`Open short option position not found: ${String(request.positionId)}`)
    }
    // Make this position's reserved margin available for its buyback. The
    // trade engine otherwise checks available cash before releasing margin.
    const releaseAmount = target.marginReservedPaise ?? 0
    const wallet = releaseAmount > 0
      ? releaseReservedCash(account.wallet, releaseAmount)
      : account.wallet
    workingAccount = {
      ...account,
      wallet,
      optionPositions: account.optionPositions.map((position) =>
        position.positionId === target.positionId
          ? { ...position, marginReservedPaise: 0 }
          : position,
      ),
    }
  }

  let marginRequiredPaise: number | undefined
  if (request.action === 'open-short') {
    const open = workingAccount.optionPositions.filter((position) => position.status === 'open')
    const { markets } = getUnderlyingData(state.game, workingAccount, config.riskFreeRate)
    if (!markets.some((market) => market.underlyingStockId === request.contract.underlyingStockId)) {
      const stock = state.game.stocks.find((item) => item.id === request.contract.underlyingStockId)
      const underlyingQuote = state.game.quotes.find((item) => item.stockId === request.contract.underlyingStockId)
      if (!stock || !underlyingQuote) throw new Error(`Underlying stock not found: ${String(request.contract.underlyingStockId)}`)
      markets.push({
        underlyingStockId: stock.id,
        spotPricePaise: rupeesToPaise(underlyingQuote.price),
        annualVolatility: stock.annualVol,
        riskFreeRate: config.riskFreeRate,
      })
    }
    const marks: OptionPositionMark[] = open.map((position) => {
      const current = getControllerOptionQuote(state, position.contract)
      if (current.status !== 'active') throw new Error(`Option position is expired: ${position.positionId}`)
      return { positionId: position.positionId, markPremiumPaise: current.premiumPaise }
    })
    const mergePositionId = request.positionId
      ?? `option-position:${request.tradeId}`
    const mergeTarget = open.find((position) => position.positionId === mergePositionId)
    if (mergeTarget && (mergeTarget.side !== 'short' || mergeTarget.contract.id !== request.contract.id)) {
      throw new Error('An existing position must be an open short on the same contract')
    }
    const candidate: RiskPosition = {
      positionId: mergePositionId,
      contract: request.contract,
      side: 'short',
      lots: request.lots + (mergeTarget?.lots ?? 0),
      markPremiumPaise: quote.premiumPaise,
    }
    const existingRiskPositions = open
      .filter((position) => position.positionId !== mergePositionId)
      .map((position) => ({
        positionId: position.positionId,
        contract: position.contract,
        side: position.side,
        lots: position.lots,
        markPremiumPaise: marks.find((mark) => mark.positionId === position.positionId)!.markPremiumPaise,
      }))
    const risk = calculateOptionsRisk(
      [...existingRiskPositions, candidate],
      markets,
      state.game.tick,
      config.riskConfig,
    )
    const alreadyReserved = open
      .filter((position) => position.side === 'short')
      .reduce((sum, position) => sum + (position.marginReservedPaise ?? 0), 0)
    if (!Number.isSafeInteger(alreadyReserved)) throw new Error('Existing option margin exceeds safe integer limits')
    // The execution engine requires a positive incremental reservation. A
    // one-paise provisional reserve is reconciled immediately after execution.
    marginRequiredPaise = Math.max(1, risk.totalMarginRequiredPaise - alreadyReserved)
  }

  const result = executeOptionTrade(workingAccount, {
    tradeId: request.tradeId,
    action: request.action,
    contract: request.contract,
    lots: request.lots,
    executedAtTick: state.game.tick,
    quote: executionQuote,
    marginRequiredPaise,
    positionId: request.positionId,
    orderId: request.orderId,
    fillId: request.fillId,
    referencePremiumPaise: request.referencePremiumPaise,
    slippagePaise: request.slippagePaise,
  })

  const openPositions = result.account.optionPositions.filter((position) => position.status === 'open')
  let finalAccount: SquareOffManagedAccount = {
    ...account,
    ...result.account,
    marginEvents: account.marginEvents,
    lastMarginStatus: account.lastMarginStatus,
    forcedSquareOffEvents: account.forcedSquareOffEvents,
  }
  if (openPositions.some((position) => position.side === 'short')) {
    const { markets } = getUnderlyingData(state.game, finalAccount, config.riskFreeRate)
    const marks: OptionPositionMark[] = openPositions.map((position) => {
      const current = getControllerOptionQuote(state, position.contract)
      if (current.status !== 'active') throw new Error(`Option position is expired: ${position.positionId}`)
      return { positionId: position.positionId, markPremiumPaise: current.premiumPaise }
    })
    const margin = revalueOptionsMargin(finalAccount, marks, markets, state.game.tick, config.riskConfig)
    finalAccount = { ...finalAccount, ...margin.account }
  }

  let advancedTrading = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  const optionNotionalPaise = request.lots * request.contract.lotSize * executionPremiumPaise
  if (!Number.isSafeInteger(optionNotionalPaise)) throw new RangeError('Option trade notional exceeds safe integer limits')
  const chargeSide = request.action === 'open-long' || request.action === 'close-short' ? 'buy' : 'sell'
  const charge = calculateTransactionCharges({
    instrument: 'option',
    side: chargeSide,
    notionalPaise: optionNotionalPaise,
    config: advancedTrading.chargeConfig,
  })
  if (charge.totalPaise > 0) {
    const wallet = applyTransactionCharges(finalAccount.wallet, charge)
    finalAccount = { ...finalAccount, wallet }
    const chargeRecord = {
      id: `${request.tradeId}:charge`,
      orderId: request.orderId ?? request.tradeId,
      ...(request.fillId ? { fillId: request.fillId } : {}),
      tick: state.game.tick,
      breakdown: charge,
    }
    finalAccount = {
      ...finalAccount,
      chargeLedger: [...(finalAccount.chargeLedger ?? []), chargeRecord],
    }
    advancedTrading = {
      ...advancedTrading,
      chargeLedger: [...advancedTrading.chargeLedger, chargeRecord],
    }
  }

  return {
    ...state,
    advancedTrading,
    optionsAccount: finalAccount,
    tradingAccount: finalAccount,
  }
}

/**
 * Estimate the incremental portfolio margin required for a pending short order.
 * Existing open short margin and other pending short-order reservations are
 * deducted so the same risk requirement is not reserved twice.
 */
function getControllerShortOrderMargin(
  state: SimulationControllerState,
  contract: OptionContract,
  lots: number,
  orderId: string,
  positionId?: string,
): number {
  const account = state.optionsAccount!
  const config = state.optionsConfig ?? DEFAULT_CONTROLLER_OPTIONS_CONFIG
  const open = account.optionPositions.filter((position) => position.status === 'open')
  const { markets } = getUnderlyingData(state.game, account, config.riskFreeRate)
  if (!markets.some((market) => market.underlyingStockId === contract.underlyingStockId)) {
    const stock = state.game.stocks.find((item) => item.id === contract.underlyingStockId)
    const quote = state.game.quotes.find((item) => item.stockId === contract.underlyingStockId)
    if (!stock || !quote) throw new Error(`Underlying stock not found: ${String(contract.underlyingStockId)}`)
    markets.push({
      underlyingStockId: stock.id,
      spotPricePaise: rupeesToPaise(quote.price),
      annualVolatility: stock.annualVol,
      riskFreeRate: config.riskFreeRate,
    })
  }

  const marks: OptionPositionMark[] = open.map((position) => {
    const mark = getControllerOptionQuote(state, position.contract)
    if (mark.status !== 'active') throw new Error(`Option position is expired: ${position.positionId}`)
    return { positionId: position.positionId, markPremiumPaise: mark.premiumPaise }
  })
  const targetId = positionId ?? `option-position:${orderId}:pending`
  const existingTarget = open.find((position) => position.positionId === targetId)
  if (existingTarget && (existingTarget.side !== 'short' || existingTarget.contract.id !== contract.id)) {
    throw new Error('An existing position must be an open short on the same contract')
  }
  const candidateQuote = getControllerOptionQuote(state, contract)
  if (candidateQuote.status !== 'active') throw new Error('Expired option contracts cannot be ordered')
  const riskPositions: RiskPosition[] = open
    .filter((position) => position.positionId !== targetId)
    .map((position) => ({
      positionId: position.positionId,
      contract: position.contract,
      side: position.side,
      lots: position.lots,
      markPremiumPaise: marks.find((mark) => mark.positionId === position.positionId)!.markPremiumPaise,
    }))
  riskPositions.push({
    positionId: targetId,
    contract,
    side: 'short',
    lots: lots + (existingTarget?.lots ?? 0),
    markPremiumPaise: candidateQuote.premiumPaise,
  })
  const report = calculateOptionsRisk(riskPositions, markets, state.game.tick, config.riskConfig)
  const openShortReserved = open
    .filter((position) => position.side === 'short')
    .reduce((sum, position) => sum + (position.marginReservedPaise ?? 0), 0)
  const pendingReserved = Object.values(state.reservedOptionMarginByOrder ?? {})
    .reduce((sum, amount) => sum + amount, 0)
  const alreadyReserved = openShortReserved + pendingReserved
  if (!Number.isSafeInteger(alreadyReserved)) throw new Error('Existing and pending option margin exceeds safe integer limits')
  return Math.max(1, report.totalMarginRequiredPaise - alreadyReserved)
}

/**
 * Place a limit order for a long option. BUY locks the maximum premium;
 * SELL reserves lots from an existing long position.
 */
function estimateOptionOrderChargeReserve(
  state: SimulationControllerState,
  side: ControllerOptionOrderSide,
  contract: OptionContract,
  lots: number,
  limitPricePaise: number,
): number {
  const quantity = lots * contract.lotSize
  if (!Number.isSafeInteger(quantity)) throw new RangeError('Option order quantity exceeds safe integer limits')
  // Use the immutable limit price so reservation integrity remains stable
  // while the underlying and theoretical option quote move between ticks.
  const notionalPaise = quantity * limitPricePaise
  if (!Number.isSafeInteger(notionalPaise)) throw new RangeError('Option charge reserve exceeds safe integer limits')
  const config = state.advancedTrading?.chargeConfig ?? DEFAULT_TRANSACTION_CHARGE_CONFIG
  return calculateTransactionCharges({
    instrument: 'option',
    side: side === 'buy' ? 'buy' : 'sell',
    notionalPaise,
    config,
  }).totalPaise
}

export function placeControllerOptionOrder(
  state: SimulationControllerState,
  request: {
    orderId: string
    side: ControllerOptionOrderSide
    contract: OptionContract
    lots: number
    limitPricePaise: number
    positionId?: string
  },
): SimulationControllerState {
  if (!state.optionsAccount) {
    throw new Error('Options are not enabled for this simulation controller')
  }
  if (!request.orderId.trim()) throw new Error('Option order ID is required')
  if ((state.optionOrders ?? []).some((order) => order.id === request.orderId)) {
    throw new Error('Option order ID already exists')
  }
  if (!Number.isSafeInteger(request.lots) || request.lots <= 0) {
    throw new Error('Lots must be a positive safe integer')
  }
  if (!Number.isSafeInteger(request.limitPricePaise) || request.limitPricePaise <= 0) {
    throw new Error('Limit premium must be a positive safe integer')
  }
  if (!state.game.stocks.some((stock) => stock.id === request.contract.underlyingStockId)) {
    throw new Error(`Underlying stock not found: ${String(request.contract.underlyingStockId)}`)
  }
  const current = getControllerOptionQuote(state, request.contract)
  if (current.status !== 'active') throw new Error('Expired option contracts cannot be ordered')
  const quantity = request.lots * request.contract.lotSize
  if (!Number.isSafeInteger(quantity)) throw new Error('Option order quantity exceeds safe integer limits')
  if (request.side === 'buy' || request.side === 'short') {
    const underlyingQuote = state.game.quotes.find((item) => item.stockId === request.contract.underlyingStockId)
    if (!underlyingQuote) throw new Error('Underlying quote is unavailable')
    const riskNotional = request.side === 'short'
      ? quantity * rupeesToPaise(underlyingQuote.price)
      : quantity * request.limitPricePaise
    if (!Number.isSafeInteger(riskNotional)) throw new RangeError('Option order risk notional exceeds safe integer limits')
    const advanced = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
    const decision = evaluateRiskControls(advanced.riskConfig, getControllerRiskContext(state, riskNotional))
    if (!decision.allowed) throw new Error(`Risk controls blocked this option order: ${decision.reasons.join('; ')}`)
  }

  let optionsAccount = state.optionsAccount
  const reservations = { ...(state.reservedOptionCashByOrder ?? {}) }
  const marginReservations = { ...(state.reservedOptionMarginByOrder ?? {}) }
  const chargeReserve = estimateOptionOrderChargeReserve(state, request.side, request.contract, request.lots, request.limitPricePaise)
  if (request.side === 'buy') {
    const premiumReserve = quantity * request.limitPricePaise
    const reserveAmount = premiumReserve + chargeReserve
    if (!Number.isSafeInteger(premiumReserve) || !Number.isSafeInteger(reserveAmount)) throw new Error('Option order value exceeds safe integer limits')
    optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, reserveAmount) }
    reservations[request.orderId] = reserveAmount
  } else if (request.side === 'sell') {
    if (!request.positionId) throw new Error('A position ID is required for an option SELL order')
    const target = optionsAccount.optionPositions.find((position) =>
      position.positionId === request.positionId && position.status === 'open' && position.side === 'long'
      && position.contract.id === request.contract.id)
    if (!target) throw new Error('Open long option position not found')
    const alreadyReserved = (state.optionOrders ?? []).filter((order) =>
      isOpenOptionOrderStatus(order.status) && order.side === 'sell' && order.positionId === request.positionId)
      .reduce((total, order) => total + order.remainingLots, 0)
    if (alreadyReserved + request.lots > target.lots) throw new Error('Insufficient unreserved long option lots')
    if (chargeReserve > 0) {
      optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, chargeReserve) }
      reservations[request.orderId] = chargeReserve
    }
  } else {
    const marginAmount = getControllerShortOrderMargin(state, request.contract, request.lots, request.orderId, request.positionId)
    const reserveAmount = marginAmount + chargeReserve
    if (!Number.isSafeInteger(reserveAmount)) throw new Error('Option margin and charge reservation exceeds safe integer limits')
    optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, reserveAmount) }
    marginReservations[request.orderId] = reserveAmount
  }

  const order: ControllerOptionOrder = {
    id: request.orderId,
    side: request.side,
    contract: request.contract,
    lots: request.lots,
    filledLots: 0,
    remainingLots: request.lots,
    fills: [],
    limitPricePaise: request.limitPricePaise,
    ...(request.positionId ? { positionId: request.positionId } : {}),
    createdAt: state.game.tick,
    status: 'pending',
  }
  return {
    ...state,
    optionsAccount,
    tradingAccount: optionsAccount,
    optionOrders: [...(state.optionOrders ?? []), order],
    reservedOptionCashByOrder: reservations,
    reservedOptionMarginByOrder: marginReservations,
  }
}


/**
 * Modify the limit premium and/or lots of a pending option order.
 * Side, contract and position are immutable; cancel and replace to change them.
 * Reservations are adjusted atomically so a failed modification leaves state unchanged.
 */
export function modifyControllerOptionOrder(
  state: SimulationControllerState,
  orderId: string,
  changes: { lots?: number; limitPricePaise?: number },
): SimulationControllerState {
  const orders = state.optionOrders ?? []
  const target = orders.find((order) => order.id === orderId)
  if (!target) throw new Error('Option order not found')
  if (target.status !== 'pending') throw new Error('Only pending option orders can be modified')
  if (!state.optionsAccount) throw new Error('Options are not enabled for this simulation controller')

  const lots = changes.lots ?? target.lots
  const limitPricePaise = changes.limitPricePaise ?? target.limitPricePaise
  if (!Number.isSafeInteger(lots) || lots <= 0) throw new Error('Lots must be a positive safe integer')
  if (!Number.isSafeInteger(limitPricePaise) || limitPricePaise <= 0) {
    throw new Error('Limit premium must be a positive safe integer')
  }
  const quantity = lots * target.contract.lotSize
  if (!Number.isSafeInteger(quantity)) throw new Error('Option order quantity exceeds safe integer limits')

  let optionsAccount = state.optionsAccount
  const cashReservations = { ...(state.reservedOptionCashByOrder ?? {}) }
  const marginReservations = { ...(state.reservedOptionMarginByOrder ?? {}) }

  if (target.side === 'buy') {
    const oldReservation = cashReservations[orderId] ?? 0
    const premiumReserve = quantity * limitPricePaise
    const chargeReserve = estimateOptionOrderChargeReserve(state, target.side, target.contract, lots, limitPricePaise)
    const newReservation = premiumReserve + chargeReserve
    if (!Number.isSafeInteger(premiumReserve) || !Number.isSafeInteger(newReservation)) throw new Error('Option order value exceeds safe integer limits')
    if (oldReservation > 0) optionsAccount = { ...optionsAccount, wallet: releaseReservedCash(optionsAccount.wallet, oldReservation) }
    optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, newReservation) }
    cashReservations[orderId] = newReservation
  } else if (target.side === 'short') {
    const oldReservation = marginReservations[orderId] ?? 0
    if (oldReservation > 0) optionsAccount = { ...optionsAccount, wallet: releaseReservedCash(optionsAccount.wallet, oldReservation) }
    delete marginReservations[orderId]
    const stateWithoutOwnReservation: SimulationControllerState = {
      ...state, optionsAccount, tradingAccount: optionsAccount, reservedOptionMarginByOrder: marginReservations,
    }
    const marginReserve = getControllerShortOrderMargin(stateWithoutOwnReservation, target.contract, lots, orderId, target.positionId)
    const chargeReserve = estimateOptionOrderChargeReserve(stateWithoutOwnReservation, target.side, target.contract, lots, limitPricePaise)
    const newReservation = marginReserve + chargeReserve
    if (!Number.isSafeInteger(newReservation)) throw new Error('Option margin and charge reservation exceeds safe integer limits')
    optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, newReservation) }
    marginReservations[orderId] = newReservation
  } else {
    if (!target.positionId) throw new Error('A position ID is required for an option SELL order')
    const position = optionsAccount.optionPositions.find((item) =>
      item.positionId === target.positionId && item.status === 'open'
      && item.side === 'long' && item.contract.id === target.contract.id)
    if (!position) throw new Error('Open long option position not found')
    const reservedByOtherOrders = orders.filter((order) =>
      order.id !== orderId && isOpenOptionOrderStatus(order.status)
      && order.side === 'sell' && order.positionId === target.positionId)
      .reduce((total, order) => total + order.remainingLots, 0)
    if (reservedByOtherOrders + lots > position.lots) {
      throw new Error('Insufficient unreserved long option lots')
    }
    const oldReservation = cashReservations[orderId] ?? 0
    if (oldReservation > 0) optionsAccount = { ...optionsAccount, wallet: releaseReservedCash(optionsAccount.wallet, oldReservation) }
    delete cashReservations[orderId]
    const chargeReserve = estimateOptionOrderChargeReserve(state, target.side, target.contract, lots, limitPricePaise)
    if (chargeReserve > 0) {
      optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, chargeReserve) }
      cashReservations[orderId] = chargeReserve
    }
  }

  return {
    ...state,
    optionsAccount,
    tradingAccount: optionsAccount,
    optionOrders: orders.map((order) => order.id === orderId
      ? { ...order, lots, remainingLots: lots - order.filledLots, limitPricePaise } : order),
    reservedOptionCashByOrder: cashReservations,
    reservedOptionMarginByOrder: marginReservations,
  }
}

/** Return the currently unfilled quantity of an option order, in lots. */
export function getControllerOptionOrderRemainingLots(order: ControllerOptionOrder): number {
  return order.remainingLots
}

/** Return a copy of the order history, including terminal orders. */
export function getControllerOptionOrderHistory(
  state: SimulationControllerState,
): ControllerOptionOrder[] {
  return [...(state.optionOrders ?? [])].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

/**
 * Validate option-order IDs, pending-order reservations and SELL lot locks.
 * Throws on inconsistent controller state; does not mutate it.
 */
export function assertControllerOptionOrderIntegrity(state: SimulationControllerState): void {
  const orders = state.optionOrders ?? []
  const ids = new Set<string>()
  for (const order of orders) {
    if (!order.id.trim() || ids.has(order.id)) throw new Error('Duplicate or empty option order ID')
    ids.add(order.id)
    if (!Number.isSafeInteger(order.lots) || order.lots <= 0) throw new Error(`Invalid lots for option order: ${order.id}`)
    if (!Number.isSafeInteger(order.filledLots) || order.filledLots < 0
      || !Number.isSafeInteger(order.remainingLots) || order.remainingLots < 0
      || order.filledLots + order.remainingLots !== order.lots) {
      throw new Error(`Invalid filled/remaining lots for option order: ${order.id}`)
    }
    if (!Array.isArray(order.fills)) throw new Error(`Invalid fills for option order: ${order.id}`)
    const fillIds = new Set<string>()
    let fillLots = 0
    for (const fill of order.fills) {
      if (!fill.fillId.trim() || fillIds.has(fill.fillId)) throw new Error(`Duplicate or empty option fill ID: ${order.id}`)
      fillIds.add(fill.fillId)
      if (!Number.isSafeInteger(fill.lots) || fill.lots <= 0
        || !Number.isSafeInteger(fill.quantity) || fill.quantity !== fill.lots * order.contract.lotSize
        || !Number.isSafeInteger(fill.premiumPaise) || fill.premiumPaise <= 0
        || !Number.isSafeInteger(fill.notionalPaise) || fill.notionalPaise !== fill.quantity * fill.premiumPaise
        || !Number.isSafeInteger(fill.executedAtTick)
        || (fill.referencePremiumPaise !== undefined && (!Number.isSafeInteger(fill.referencePremiumPaise) || fill.referencePremiumPaise <= 0))
        || (fill.slippagePaise !== undefined && (!Number.isSafeInteger(fill.slippagePaise) || fill.slippagePaise < 0))
        || (fill.referencePremiumPaise !== undefined && fill.slippagePaise !== undefined
          && Math.abs(fill.premiumPaise - fill.referencePremiumPaise) !== fill.slippagePaise)) {
        throw new Error(`Invalid option fill record: ${order.id}`)
      }
      fillLots += fill.lots
      if (!Number.isSafeInteger(fillLots)) throw new Error(`Option fill lots exceed safe integer limits: ${order.id}`)
    }
    if (fillLots !== order.filledLots) throw new Error(`Option fill total does not match filled lots: ${order.id}`)
    if (order.status === 'filled' && order.remainingLots !== 0) {
      throw new Error(`Filled option order has remaining lots: ${order.id}`)
    }
    if (order.status === 'pending' && order.filledLots !== 0) {
      throw new Error(`Pending option order cannot have fills: ${order.id}`)
    }
    if (order.status === 'partially-filled' && (order.filledLots <= 0 || order.remainingLots <= 0)) {
      throw new Error(`Partially filled option order must have filled and remaining lots: ${order.id}`)
    }
    if (order.status === 'filled' && order.filledLots !== order.lots) {
      throw new Error(`Filled option order does not match requested lots: ${order.id}`)
    }
    if (!Number.isSafeInteger(order.limitPricePaise) || order.limitPricePaise <= 0) {
      throw new Error(`Invalid limit premium for option order: ${order.id}`)
    }
    const cash = (state.reservedOptionCashByOrder ?? {})[order.id] ?? 0
    const margin = (state.reservedOptionMarginByOrder ?? {})[order.id] ?? 0
    if (!isOpenOptionOrderStatus(order.status) && (cash !== 0 || margin !== 0)) {
      throw new Error(`Terminal option order retains a reservation: ${order.id}`)
    }
    if (isOpenOptionOrderStatus(order.status) && order.side === 'buy') {
      const premium = order.remainingLots * order.contract.lotSize * order.limitPricePaise
      const fees = estimateOptionOrderChargeReserve(state, order.side, order.contract, order.remainingLots, order.limitPricePaise)
      const expected = premium + fees
      if (!Number.isSafeInteger(expected) || cash !== expected || margin !== 0) {
        throw new Error(`Option BUY premium/charge reservation mismatch: ${order.id}`)
      }
    }
    if (isOpenOptionOrderStatus(order.status) && order.side === 'short' && (margin <= 0 || cash !== 0)) {
      throw new Error(`Option short-order margin/charge reservation mismatch: ${order.id}`)
    }
    if (isOpenOptionOrderStatus(order.status) && order.side === 'sell') {
      const expected = estimateOptionOrderChargeReserve(state, order.side, order.contract, order.remainingLots, order.limitPricePaise)
      if (cash !== expected || margin !== 0) {
        throw new Error(`Option SELL charge reservation mismatch: ${order.id}`)
      }
      const position = state.optionsAccount?.optionPositions.find((item) =>
        item.positionId === order.positionId && item.status === 'open'
        && item.side === 'long' && item.contract.id === order.contract.id)
      if (!position) throw new Error(`Option SELL order references no open long position: ${order.id}`)
    }
  }
  for (const orderId of Object.keys(state.reservedOptionCashByOrder ?? {})) {
    const order = orders.find((item) => item.id === orderId)
    if (!order || !isOpenOptionOrderStatus(order.status) || (order.side !== 'buy' && order.side !== 'sell')) {
      throw new Error(`Orphaned option cash reservation: ${orderId}`)
    }
  }
  for (const orderId of Object.keys(state.reservedOptionMarginByOrder ?? {})) {
    const order = orders.find((item) => item.id === orderId)
    if (!order || !isOpenOptionOrderStatus(order.status) || order.side !== 'short') {
      throw new Error(`Orphaned option margin reservation: ${orderId}`)
    }
  }
  for (const position of state.optionsAccount?.optionPositions ?? []) {
    if (position.status !== 'open' || position.side !== 'long') continue
    const reservedLots = orders.filter((order) => isOpenOptionOrderStatus(order.status)
      && order.side === 'sell' && order.positionId === position.positionId)
      .reduce((total, order) => total + order.remainingLots, 0)
    if (reservedLots > position.lots) throw new Error(`Option SELL orders over-reserve position: ${position.positionId}`)
  }
}

/** Cancel the unfilled remainder of an open option limit order and release its remaining reservations. */
export function cancelControllerOptionOrder(
  state: SimulationControllerState,
  orderId: string,
): SimulationControllerState {
  const orders = state.optionOrders ?? []
  const target = orders.find((order) => order.id === orderId)
  if (!target) throw new Error('Option order not found')
  if (!isOpenOptionOrderStatus(target.status)) {
    throw new Error('Only pending or partially-filled option orders can be cancelled')
  }
  const reservations = { ...(state.reservedOptionCashByOrder ?? {}) }
  const marginReservations = { ...(state.reservedOptionMarginByOrder ?? {}) }
  let optionsAccount = state.optionsAccount
  const reserved = reservations[orderId] ?? 0
  const reservedMargin = marginReservations[orderId] ?? 0
  if (reserved > 0 && optionsAccount) {
    optionsAccount = { ...optionsAccount, wallet: releaseReservedCash(optionsAccount.wallet, reserved) }
  }
  if (reservedMargin > 0 && optionsAccount) {
    optionsAccount = { ...optionsAccount, wallet: releaseReservedCash(optionsAccount.wallet, reservedMargin) }
  }
  // Reservations cover only the still-open remainder. Executed fills and the
  // position/margin created by those fills remain untouched by cancellation.
  delete reservations[orderId]
  delete marginReservations[orderId]
  return {
    ...state,
    ...(optionsAccount ? { optionsAccount, tradingAccount: optionsAccount } : {}),
    optionOrders: orders.map((order) => order.id === orderId ? { ...order, status: 'cancelled' } : order),
    reservedOptionCashByOrder: reservations,
    reservedOptionMarginByOrder: marginReservations,
  }
}

/**
 * Calculate a deterministic, adverse execution premium for one option fill.
 * The option premium tick is ₹0.05 (5 paise). BUY pays up; SELL/SHORT receive
 * less. A limit order is never executed beyond its limit price.
 */
export function getControllerOptionExecutionPrice(input: {
  seed: string | number
  orderId: string
  side: ControllerOptionOrderSide
  referencePremiumPaise: number
  limitPricePaise: number
  fillLots: number
  availableLots: number
  fillSequence: number
  executedAtTick: Tick
}): { premiumPaise: number; slippagePaise: number } {
  const {
    seed, orderId, side, referencePremiumPaise, limitPricePaise,
    fillLots, availableLots, fillSequence, executedAtTick,
  } = input
  for (const [label, value] of Object.entries({
    referencePremiumPaise, limitPricePaise, fillLots, availableLots, fillSequence,
  })) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} must be a positive safe integer`)
  }
  if (fillLots > availableLots) throw new RangeError('Fill lots cannot exceed available lots')
  const utilization = Math.min(1, fillLots / availableLots)
  const randomSeed = hashSeed(`${seed}:option-slippage:${orderId}`)
  const jitter = hashToUnit(randomSeed, executedAtTick, fillSequence) < 0.5 ? 0 : 1
  const slippageTicks = 1 + Math.ceil(utilization * 2) + jitter
  const rawSlippagePaise = slippageTicks * 5
  const adversePremium = side === 'buy'
    ? referencePremiumPaise + rawSlippagePaise
    : referencePremiumPaise - rawSlippagePaise
  const tickRoundedPremium = side === 'buy'
    ? Math.ceil(adversePremium / 5) * 5
    : Math.floor(adversePremium / 5) * 5
  // A non-tick-aligned limit is still accepted for compatibility, but the
  // resulting execution must remain on a valid ₹0.05 premium tick.
  const tickSafeLimit = side === 'buy'
    ? Math.floor(limitPricePaise / 5) * 5
    : Math.ceil(limitPricePaise / 5) * 5
  if (side === 'buy' && tickSafeLimit < 5) {
    throw new RangeError('BUY limit is below the minimum option premium tick')
  }
  const boundedPremium = side === 'buy'
    ? Math.min(tickRoundedPremium, tickSafeLimit)
    : Math.max(tickRoundedPremium, tickSafeLimit)
  const premiumPaise = Math.max(5, boundedPremium)
  return {
    premiumPaise,
    slippagePaise: Math.abs(premiumPaise - referencePremiumPaise),
  }
}

function processControllerOptionOrders(
  state: SimulationControllerState,
  processedTick: Tick,
): SimulationControllerState {
  if (!state.optionsAccount || !(state.optionOrders ?? []).some((order) => isOpenOptionOrderStatus(order.status))) return state
  let working = state
  // Each option contract owns a separate premium-level book for this tick.
  // Orders for the same contract consume that shared book in price-time order.
  const remainingDepthByContract = new Map<string, OptionDepthSnapshot>()

  const matchingQueue = [...(state.optionOrders ?? [])].sort((a, b) =>
    a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  )
  for (const order of matchingQueue) {
    if (!isOpenOptionOrderStatus(order.status) || state.game.tick < order.createdAt) continue
    const quote = getControllerOptionQuote(working, order.contract)
    if (quote.status !== 'active') {
      const reservations = { ...(working.reservedOptionCashByOrder ?? {}) }
      const reserved = reservations[order.id] ?? 0
      const marginReservations = { ...(working.reservedOptionMarginByOrder ?? {}) }
      const reservedMargin = marginReservations[order.id] ?? 0
      let account = working.optionsAccount!
      if (reserved > 0) account = { ...account, wallet: releaseReservedCash(account.wallet, reserved) }
      if (reservedMargin > 0) account = { ...account, wallet: releaseReservedCash(account.wallet, reservedMargin) }
      delete reservations[order.id]
      delete marginReservations[order.id]
      working = {
        ...working,
        optionsAccount: account,
        tradingAccount: account,
        reservedOptionCashByOrder: reservations,
        reservedOptionMarginByOrder: marginReservations,
        optionOrders: (working.optionOrders ?? []).map((item) => item.id === order.id
          ? { ...item, status: 'cancelled', rejectionReason: 'Contract expired before execution' } : item),
      }
      continue
    }
    if (quote.premiumPaise <= 0) continue
    const underlyingStock = working.game.stocks.find((item) => item.id === order.contract.underlyingStockId)
    if (!underlyingStock) throw new Error(`Underlying stock not found: ${order.contract.underlyingStockId}`)
    let depth = remainingDepthByContract.get(order.contract.id)
    if (!depth) {
      depth = generateOptionDepth({
        seed: working.game.seed,
        contract: order.contract,
        tick: processedTick,
        midPremiumPaise: quote.premiumPaise,
        bestBidPremiumPaise: quote.bidPricePaise ?? undefined,
        bestAskPremiumPaise: quote.askPricePaise ?? undefined,
        annualizedVolatility: underlyingStock.annualVol,
      })
      remainingDepthByContract.set(order.contract.id, depth)
    }
    const depthExecution = executeOptionDepth({
      depth,
      side: order.side === 'buy' ? 'buy' : 'sell',
      lots: order.remainingLots,
      limitPremiumPaise: order.limitPricePaise,
    })
    const fillLots = depthExecution.filledLots
    const availableLots = order.side === 'buy' ? depth.askLots : depth.bidLots
    if (fillLots <= 0 || availableLots <= 0 || depthExecution.averagePremiumPaise === null) continue
    const referencePremiumPaise = depthExecution.averagePremiumPaise
    const remainingLots = order.remainingLots - fillLots
    const nextFilledLots = order.filledLots + fillLots
    const fillQuantity = fillLots * order.contract.lotSize
    if (!Number.isSafeInteger(fillQuantity)) {
      throw new Error(`Option fill quantity exceeds safe integer limits: ${order.id}`)
    }
    const fillSequence = order.fills.length + 1
    const executionPrice = getControllerOptionExecutionPrice({
      seed: working.game.seed,
      orderId: order.id,
      side: order.side,
      referencePremiumPaise,
      limitPricePaise: order.limitPricePaise,
      fillLots,
      availableLots,
      fillSequence,
      executedAtTick: processedTick,
    })
    const fillNotionalPaise = fillQuantity * executionPrice.premiumPaise
    if (!Number.isSafeInteger(fillNotionalPaise)) {
      throw new Error(`Option fill value exceeds safe integer limits: ${order.id}`)
    }

    // Work on an isolated candidate. If execution or reservation of the
    // remainder fails, discard the candidate and reject only the unfilled
    // remainder; previous fills remain recorded and accounted for.
    try {
      let candidate = working
      const cashReservations = { ...(candidate.reservedOptionCashByOrder ?? {}) }
      const marginReservations = { ...(candidate.reservedOptionMarginByOrder ?? {}) }
      const reservedCash = cashReservations[order.id] ?? 0
      const reservedMargin = marginReservations[order.id] ?? 0
      let account = candidate.optionsAccount!

      if (reservedCash > 0) {
        account = { ...account, wallet: releaseReservedCash(account.wallet, reservedCash) }
        delete cashReservations[order.id]
      } else if (order.side === 'buy') {
        throw new Error(`Option BUY reservation missing: ${order.id}`)
      }
      if (order.side === 'short') {
        if (reservedMargin <= 0) throw new Error(`Option short-order margin reservation missing: ${order.id}`)
        account = { ...account, wallet: releaseReservedCash(account.wallet, reservedMargin) }
        delete marginReservations[order.id]
      }
      candidate = {
        ...candidate,
        optionsAccount: account,
        tradingAccount: account,
        reservedOptionCashByOrder: cashReservations,
        reservedOptionMarginByOrder: marginReservations,
      }

      const stablePositionId = order.positionId ?? `option-position:${order.id}`
      const filled = placeControllerOptionTrade(candidate, {
        tradeId: `${order.id}:fill:${fillSequence}`,
        action: order.side === 'buy' ? 'open-long' : order.side === 'sell' ? 'close-long' : 'open-short',
        contract: order.contract,
        lots: fillLots,
        executionPremiumPaise: executionPrice.premiumPaise,
        orderId: order.id,
        fillId: `${order.id}:fill:${fillSequence}`,
        referencePremiumPaise,
        slippagePaise: executionPrice.slippagePaise,
        positionId: stablePositionId,
      })
      candidate = filled

      // Re-lock only the still-open quantity. Short margin is recalculated
      // against the now-updated portfolio, rather than prorating a stale risk
      // estimate across fills.
      if (remainingLots > 0 && (order.side === 'buy' || order.side === 'sell')) {
        const remainingQuantity = remainingLots * order.contract.lotSize
        const remainingPremium = order.side === 'buy' ? remainingQuantity * order.limitPricePaise : 0
        if (!Number.isSafeInteger(remainingQuantity) || !Number.isSafeInteger(remainingPremium)) {
          throw new Error(`Option remainder reservation exceeds safe integer limits: ${order.id}`)
        }
        const chargeReserve = estimateOptionOrderChargeReserve(candidate, order.side, order.contract, remainingLots, order.limitPricePaise)
        const remainingCash = remainingPremium + chargeReserve
        if (!Number.isSafeInteger(remainingCash)) throw new Error(`Option remainder charge reservation exceeds safe integer limits: ${order.id}`)
        if (remainingCash > 0) {
          const nextAccount = candidate.optionsAccount!
          const reservedAccount = { ...nextAccount, wallet: reserveCash(nextAccount.wallet, remainingCash) }
          candidate = {
            ...candidate,
            optionsAccount: reservedAccount,
            tradingAccount: reservedAccount,
            reservedOptionCashByOrder: { ...(candidate.reservedOptionCashByOrder ?? {}), [order.id]: remainingCash },
          }
        }
      } else if (remainingLots > 0 && order.side === 'short') {
        const pendingPositionId = order.positionId ?? stablePositionId
        const remainingMargin = getControllerShortOrderMargin(candidate, order.contract, remainingLots, order.id, pendingPositionId)
        const chargeReserve = estimateOptionOrderChargeReserve(candidate, order.side, order.contract, remainingLots, order.limitPricePaise)
        const totalReserve = remainingMargin + chargeReserve
        if (!Number.isSafeInteger(totalReserve)) throw new Error(`Option short remainder reservation exceeds safe integer limits: ${order.id}`)
        const nextAccount = candidate.optionsAccount!
        const reservedAccount = { ...nextAccount, wallet: reserveCash(nextAccount.wallet, totalReserve) }
        candidate = {
          ...candidate,
          optionsAccount: reservedAccount,
          tradingAccount: reservedAccount,
          reservedOptionMarginByOrder: { ...(candidate.reservedOptionMarginByOrder ?? {}), [order.id]: totalReserve },
        }
      }

      const fill = {
        fillId: `${order.id}:fill:${fillSequence}`,
        lots: fillLots,
        quantity: fillQuantity,
        premiumPaise: executionPrice.premiumPaise,
        notionalPaise: fillNotionalPaise,
        executedAtTick: candidate.game.tick,
        referencePremiumPaise,
        slippagePaise: executionPrice.slippagePaise,
      }
      const fills = [...order.fills, fill]
      const totalFilledNotional = fills.reduce((sum, item) => sum + item.notionalPaise, 0)
      if (!Number.isSafeInteger(totalFilledNotional)) throw new Error(`Option fill total exceeds safe integer limits: ${order.id}`)
      const averageFillPrice = Math.round(totalFilledNotional / (nextFilledLots * order.contract.lotSize))
      candidate = {
        ...candidate,
        optionOrders: (candidate.optionOrders ?? []).map((item) => item.id === order.id
          ? {
              ...item,
              filledLots: nextFilledLots,
              remainingLots,
              fills,
              status: remainingLots === 0 ? 'filled' : 'partially-filled',
              ...(remainingLots === 0 ? { filledAt: candidate.game.tick } : {}),
              fillPricePaise: averageFillPrice,
            } : item),
      }
      working = candidate
      remainingDepthByContract.set(
        order.contract.id,
      consumeOptionDepth(depth, order.side === 'buy' ? 'buy' : 'sell', depthExecution),
    )
    } catch (error) {
      const currentAccount = working.optionsAccount!
      const currentReserved = (working.reservedOptionCashByOrder ?? {})[order.id] ?? 0
      const currentReservedMargin = (working.reservedOptionMarginByOrder ?? {})[order.id] ?? 0
      let released = currentAccount
      if (currentReserved > 0) released = { ...released, wallet: releaseReservedCash(released.wallet, currentReserved) }
      if (currentReservedMargin > 0) released = { ...released, wallet: releaseReservedCash(released.wallet, currentReservedMargin) }
      const reservations = { ...(working.reservedOptionCashByOrder ?? {}) }
      const marginReservationsOnReject = { ...(working.reservedOptionMarginByOrder ?? {}) }
      delete reservations[order.id]
      delete marginReservationsOnReject[order.id]
      working = {
        ...working,
        optionsAccount: released,
        tradingAccount: released,
        reservedOptionCashByOrder: reservations,
        reservedOptionMarginByOrder: marginReservationsOnReject,
        optionOrders: (working.optionOrders ?? []).map((item) => item.id === order.id
          ? { ...item, status: 'rejected', rejectionReason: error instanceof Error ? error.message : 'Execution failed' } : item),
      }
    }
  }
  // Keep the externally visible order collection canonical as well as the
  // matching queue. This makes equivalent states identical even when their
  // input arrays were supplied in a different order.
  return {
    ...working,
    optionOrders: [...(working.optionOrders ?? [])].sort((a, b) =>
      a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    ),
  }
}

/**
 * Replace risk and transaction-cost assumptions without mutating the current
 * controller snapshot. Existing historical charge records are retained.
 */
export function configureAdvancedTrading(
  state: SimulationControllerState,
  patch: { riskConfig?: RiskControlConfig; chargeConfig?: TransactionChargeConfig },
): SimulationControllerState {
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  if (patch.riskConfig) validateRiskControlConfig(patch.riskConfig)
  if (patch.chargeConfig) {
    validateTransactionChargeConfig(patch.chargeConfig)
    const hasWorkingStockOrders = state.tradingAccount.orders.some((order) =>
      order.status === 'pending' || order.status === 'partially-filled')
    const hasWorkingOptionOrders = (state.optionOrders ?? []).some((order) => isOpenOptionOrderStatus(order.status))
    if (hasWorkingStockOrders || hasWorkingOptionOrders) {
      throw new Error('Cancel pending or partially-filled stock and option orders before changing transaction-charge assumptions')
    }
  }
  const nextAdvanced: AdvancedTradingState = {
    ...current,
    ...(patch.riskConfig ? { riskConfig: { ...patch.riskConfig } } : {}),
    ...(patch.chargeConfig ? { chargeConfig: { enabled: patch.chargeConfig.enabled, equity: { ...patch.chargeConfig.equity }, option: { ...patch.chargeConfig.option } } } : {}),
  }
  const nextTradingAccount = patch.chargeConfig
    ? { ...state.tradingAccount, chargeConfig: nextAdvanced.chargeConfig }
    : state.tradingAccount
  return {
    ...state,
    tradingAccount: nextTradingAccount,
    ...(state.optionsAccount ? { optionsAccount: { ...state.optionsAccount, ...nextTradingAccount } } : {}),
    advancedTrading: nextAdvanced,
  }
}

/** Add a disabled-by-default strategy definition to the saved controller. */
export function addControllerStrategy(
  state: SimulationControllerState,
  strategy: StrategyDefinition,
): SimulationControllerState {
  validateStrategy(strategy)
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  if (current.strategies.some((item) => item.id === strategy.id)) throw new Error(`Strategy ID already exists: ${strategy.id}`)
  if (!state.game.stocks.some((stock) => stock.id === strategy.stockId)) throw new Error(`Stock not found: ${String(strategy.stockId)}`)
  return { ...state, advancedTrading: { ...current, strategies: [...current.strategies, { ...strategy, enabled: false }] } }
}

export function updateControllerStrategy(
  state: SimulationControllerState,
  strategy: StrategyDefinition,
): SimulationControllerState {
  validateStrategy(strategy)
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  const existing = current.strategies.find((item) => item.id === strategy.id)
  if (!existing) throw new Error(`Strategy not found: ${strategy.id}`)
  if (!state.game.stocks.some((stock) => stock.id === strategy.stockId)) throw new Error(`Stock not found: ${String(strategy.stockId)}`)
  return {
    ...state,
    advancedTrading: {
      ...current,
      strategies: current.strategies.map((item) => item.id === strategy.id
        ? { ...strategy, enabled: item.enabled, createdAt: item.createdAt, lastTriggeredAt: item.lastTriggeredAt }
        : item),
    },
  }
}

export function addControllerConditionalEntry(
  state: SimulationControllerState,
  rule: ConditionalEntryRule,
): SimulationControllerState {
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  if (!state.game.stocks.some((stock) => stock.id === rule.stockId)) throw new Error(`Stock not found: ${String(rule.stockId)}`)
  if (current.conditionalEntryRules.some((item) => item.id === rule.id)) throw new Error(`Conditional entry ID already exists: ${rule.id}`)
  return { ...state, advancedTrading: { ...current, conditionalEntryRules: [...current.conditionalEntryRules, rule] } }
}

export function addControllerScheduledExit(
  state: SimulationControllerState,
  rule: ScheduledExitRule,
): SimulationControllerState {
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  if (!state.game.stocks.some((stock) => stock.id === rule.stockId)) throw new Error(`Stock not found: ${String(rule.stockId)}`)
  if (current.scheduledExitRules.some((item) => item.id === rule.id)) throw new Error(`Scheduled exit ID already exists: ${rule.id}`)
  return { ...state, advancedTrading: { ...current, scheduledExitRules: [...current.scheduledExitRules, rule] } }
}

export function cancelControllerConditionalEntry(
  state: SimulationControllerState,
  ruleId: string,
): SimulationControllerState {
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  const target = current.conditionalEntryRules.find((item) => item.id === ruleId)
  if (!target) throw new Error(`Conditional entry not found: ${ruleId}`)
  if (target.status !== 'active') throw new Error('Only active conditional entries can be cancelled')
  return {
    ...state,
    advancedTrading: {
      ...current,
      conditionalEntryRules: current.conditionalEntryRules.map((item) => item.id === ruleId ? { ...item, status: 'cancelled' } : item),
    },
  }
}

export function cancelControllerScheduledExit(
  state: SimulationControllerState,
  ruleId: string,
): SimulationControllerState {
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  const target = current.scheduledExitRules.find((item) => item.id === ruleId)
  if (!target) throw new Error(`Scheduled exit not found: ${ruleId}`)
  if (target.status !== 'active') throw new Error('Only active scheduled exits can be cancelled')
  return {
    ...state,
    advancedTrading: {
      ...current,
      scheduledExitRules: current.scheduledExitRules.map((item) => item.id === ruleId ? { ...item, status: 'cancelled' } : item),
    },
  }
}

export function submitControllerOptionStrategyPlan(
  state: SimulationControllerState,
  plan: OptionStrategyPlan,
): SimulationControllerState {
  if (!state.optionsAccount) throw new Error('Options must be enabled before submitting a strategy')
  if (plan.status !== 'draft') throw new Error('Only draft option strategies can be submitted')
  let working = state
  let submittedPlan = plan
  for (const leg of plan.legs) {
    const orderId = `${plan.id}:${leg.id}`
    working = placeControllerOptionOrder(working, {
      orderId,
      side: leg.side,
      contract: leg.contract,
      lots: leg.lots,
      limitPricePaise: leg.limitPricePaise,
      ...(leg.positionId ? { positionId: leg.positionId } : {}),
    })
    submittedPlan = attachOptionStrategyOrder(submittedPlan, leg.id, orderId, state.game.tick)
  }
  const current = working.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  if (current.optionStrategyPlans.some((item) => item.id === plan.id)) throw new Error(`Options strategy ID already exists: ${plan.id}`)
  return {
    ...working,
    advancedTrading: {
      ...current,
      optionStrategyPlans: [...current.optionStrategyPlans, submittedPlan],
    },
  }
}

export function recoverControllerOptionStrategyPlan(
  state: SimulationControllerState,
  planId: string,
  action: 'cancel' | 'unwind',
): SimulationControllerState {
  if (!state.optionsAccount) throw new Error('Options are not enabled for this simulation controller')
  let working = state
  let advanced = working.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  let plan = advanced.optionStrategyPlans.find((item) => item.id === planId)
  if (!plan) throw new Error(`Options strategy not found: ${planId}`)
  if (plan.status === 'closed' || plan.status === 'cancelled') throw new Error(`Options strategy is already ${plan.status}`)

  // Cancel every still-working leg first. Each cancellation releases only the
  // reservation for the unfilled remainder; already executed positions remain.
  for (const leg of plan.legs) {
    if (!leg.orderId) continue
    const order = (working.optionOrders ?? []).find((item) => item.id === leg.orderId)
    if (order && isOpenOptionOrderStatus(order.status)) {
      working = cancelControllerOptionOrder(working, order.id)
    }
  }

  advanced = working.advancedTrading ?? advanced
  plan = advanced.optionStrategyPlans.find((item) => item.id === planId)!
  const cancelledLegs = plan.legs.map((leg) => {
    const order = (working.optionOrders ?? []).find((item) => item.id === leg.orderId)
    if ((order?.status === 'cancelled' || order?.status === 'rejected')
      && leg.status !== 'filled' && leg.status !== 'cancelled' && leg.status !== 'rejected') {
      return { ...leg, status: order.status === 'cancelled' ? 'cancelled' as const : 'rejected' as const }
    }
    return leg
  })
  plan = {
    ...plan,
    legs: cancelledLegs,
    status: cancelledLegs.some((leg) => leg.filledLots > 0) ? 'recovery-required' : 'cancelled',
    recoveryReason: cancelledLegs.some((leg) => leg.filledLots > 0)
      ? 'Working legs cancelled; executed exposure requires review or unwind'
      : undefined,
    updatedAt: working.game.tick,
  }
  advanced = {
    ...advanced,
    optionStrategyPlans: advanced.optionStrategyPlans.map((item) => item.id === planId ? plan! : item),
  }
  working = { ...working, advancedTrading: advanced }

  if (action === 'unwind') {
    let recoveredLotsByLeg = { ...(plan.recoveredLotsByLeg ?? {}) }
    let recoveryErrors: string[] = []
    for (const leg of plan.legs) {
      if (leg.side !== 'buy' && leg.side !== 'short') continue
      const alreadyRecovered = recoveredLotsByLeg[leg.id] ?? 0
      const outstandingLots = Math.max(0, leg.filledLots - alreadyRecovered)
      if (outstandingLots === 0) continue
      const positionId = leg.positionId ?? (leg.orderId ? `option-position:${leg.orderId}` : '')
      const position = working.optionsAccount?.optionPositions.find((item) =>
        item.positionId === positionId && item.status === 'open')
      if (!position) {
        recoveredLotsByLeg[leg.id] = leg.filledLots
        continue
      }
      const lotsToClose = Math.min(outstandingLots, position.lots)
      if (lotsToClose <= 0) {
        recoveredLotsByLeg[leg.id] = leg.filledLots
        continue
      }
      try {
        working = placeControllerOptionTrade(working, {
          tradeId: `RECOVERY:${planId}:${leg.id}:${working.game.tick}`,
          action: leg.side === 'buy' ? 'close-long' : 'close-short',
          contract: leg.contract,
          lots: lotsToClose,
          positionId,
        })
        recoveredLotsByLeg[leg.id] = alreadyRecovered + lotsToClose
      } catch (error) {
        recoveryErrors.push(`${leg.id}: ${error instanceof Error ? error.message : 'Unable to unwind leg'}`)
      }
    }
    const allRecovered = plan.legs.every((leg) => leg.side === 'sell'
      || (recoveredLotsByLeg[leg.id] ?? 0) >= leg.filledLots)
    const latest = working.advancedTrading ?? advanced
    const updatedPlan: OptionStrategyPlan = {
      ...plan,
      recoveredLotsByLeg,
      status: allRecovered && recoveryErrors.length === 0 ? 'closed' : 'recovery-required',
      recoveryReason: recoveryErrors.length
        ? recoveryErrors.join('; ')
        : allRecovered ? undefined : 'Some filled option exposure remains open',
      updatedAt: working.game.tick,
    }
    working = {
      ...working,
      advancedTrading: {
        ...latest,
        optionStrategyPlans: latest.optionStrategyPlans.map((item) => item.id === planId ? updatedPlan : item),
      },
    }
  }
  return working
}

export function addControllerOptionStrategyPlan(
  state: SimulationControllerState,
  plan: OptionStrategyPlan,
): SimulationControllerState {
  if (!state.optionsAccount) throw new Error('Options must be enabled before adding an options strategy')
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  if (current.optionStrategyPlans.some((item) => item.id === plan.id)) throw new Error(`Options strategy ID already exists: ${plan.id}`)
  for (const leg of plan.legs) {
    if (!state.game.stocks.some((stock) => stock.id === leg.contract.underlyingStockId)) throw new Error(`Underlying stock not found: ${leg.contract.underlyingStockId}`)
  }
  return { ...state, advancedTrading: { ...current, optionStrategyPlans: [...current.optionStrategyPlans, plan] } }
}

export function setControllerStrategyEnabled(
  state: SimulationControllerState,
  strategyId: string,
  enabled: boolean,
): SimulationControllerState {
  const current = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  if (!current.strategies.some((strategy) => strategy.id === strategyId)) throw new Error(`Strategy not found: ${strategyId}`)
  return {
    ...state,
    advancedTrading: {
      ...current,
      strategies: current.strategies.map((strategy) => strategy.id === strategyId ? { ...strategy, enabled } : strategy),
    },
  }
}

function reconcileOptionStrategyPlans(
  advancedTrading: AdvancedTradingState,
  optionOrders: ControllerOptionOrder[] | undefined,
  tick: Tick,
): AdvancedTradingState {
  if (!optionOrders?.length || !advancedTrading.optionStrategyPlans.length) return advancedTrading
  const plans = advancedTrading.optionStrategyPlans.map((plan) => {
    if (plan.status === 'closed' || plan.status === 'cancelled') return plan
    let updated = plan
    for (const leg of plan.legs) {
      if (!leg.orderId) continue
      const order = optionOrders.find((item) => item.id === leg.orderId)
      if (!order) continue
      let unaccountedLots = order.filledLots - (updated.legs.find((item) => item.id === leg.id)?.filledLots ?? 0)
      for (const fill of order.fills) {
        if (unaccountedLots <= 0) break
        const alreadyRecorded = updated.legs.find((item) => item.id === leg.id)?.filledLots ?? 0
        const priorLots = order.fills.slice(0, order.fills.indexOf(fill)).reduce((sum, item) => sum + item.lots, 0)
        const remainingInFill = Math.max(0, fill.lots - Math.max(0, alreadyRecorded - priorLots))
        const lotsToRecord = Math.min(unaccountedLots, remainingInFill)
        if (lotsToRecord > 0) {
          updated = recordOptionStrategyLegFill(updated, {
            legId: leg.id,
            filledLots: lotsToRecord,
            premiumPaise: fill.premiumPaise,
            tick: fill.executedAtTick,
          })
          unaccountedLots -= lotsToRecord
        }
      }
      const currentLeg = updated.legs.find((item) => item.id === leg.id)!
      if ((order.status === 'cancelled' || order.status === 'rejected')
        && currentLeg.status !== 'filled' && currentLeg.status !== 'cancelled' && currentLeg.status !== 'rejected') {
        updated = markOptionStrategyLegTerminal(updated, {
          legId: leg.id,
          status: order.status === 'cancelled' ? 'cancelled' : 'rejected',
          reason: order.rejectionReason,
          tick,
        })
      }
    }
    return updated
  })
  return { ...advancedTrading, optionStrategyPlans: plans }
}

function buildStrategyMarketContexts(
  game: GameState,
  history: MarketHistory,
  tradingAccount: TradingAccount,
  tick: Tick,
): StrategyMarketContext[] {
  return game.quotes.map((quote) => {
    const candles = history[String(quote.stockId)] ?? []
    const historicalPrices = candles.map((candle) => Math.round(candle.close * 100))
    const currentPricePaise = rupeesToPaise(quote.price)
    const indicators = calculateStrategyIndicators([...historicalPrices, currentPricePaise])
    const previousIndicators = calculateStrategyIndicators(historicalPrices)
    const dailyChangeBps = quote.prevClose > 0
      ? Math.round((quote.price - quote.prevClose) / quote.prevClose * 10_000)
      : 0
    return {
      tick,
      stockId: quote.stockId,
      pricePaise: currentPricePaise,
      dailyChangeBps,
      indicators,
      previousIndicators,
      availableCashPaise: tradingAccount.wallet.cashBalancePaise - tradingAccount.wallet.reservedCashPaise,
    }
  })
}

function processAdvancedStockRules(input: {
  state: SimulationControllerState
  game: GameState
  history: MarketHistory
  tradingAccount: TradingAccount
  advancedTrading: AdvancedTradingState
  tick: Tick
}): { tradingAccount: TradingAccount; advancedTrading: AdvancedTradingState } {
  let tradingAccount = input.tradingAccount
  let advancedTrading = input.advancedTrading
  const contexts = buildStrategyMarketContexts(input.game, input.history, tradingAccount, input.tick)
  const contextByStock = new Map(contexts.map((context) => [String(context.stockId), context]))

  const automationResult = evaluateAdvancedAutomation({
    conditionalEntries: advancedTrading.conditionalEntryRules,
    scheduledExits: advancedTrading.scheduledExitRules,
    contexts,
    tick: input.tick,
  })
  advancedTrading = {
    ...advancedTrading,
    conditionalEntryRules: automationResult.conditionalEntries,
    scheduledExitRules: automationResult.scheduledExits,
  }

  const submitAutomatedOrder = (
    strategyId: string,
    stockId: StockId,
    side: 'buy' | 'sell',
    quantity: number,
    suffix: string,
  ) => {
    const orderId = `AUTO:${strategyId}:${input.tick}:${suffix}`
    try {
      const next = placeControllerOrder(
        { ...input.state, game: input.game, history: input.history, tradingAccount, advancedTrading },
        { stockId, side, type: 'market', quantity },
        orderId,
      )
      tradingAccount = next.tradingAccount
      advancedTrading = {
        ...advancedTrading,
        monitorEvents: appendStrategyMonitorEvent(advancedTrading.monitorEvents, {
          id: `${orderId}:submitted`,
          strategyId,
          tick: input.tick,
          type: 'order-submitted',
          orderId,
          message: `${side.toUpperCase()} ${quantity} shares submitted`,
        }),
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Automated order rejected'
      const riskBlocked = message.startsWith('Risk controls blocked')
      advancedTrading = {
        ...advancedTrading,
        monitorEvents: appendStrategyMonitorEvent(advancedTrading.monitorEvents, {
          id: `${orderId}:${riskBlocked ? 'risk' : 'rejected'}`,
          strategyId,
          tick: input.tick,
          type: riskBlocked ? 'risk-blocked' : 'rejected',
          orderId,
          message,
        }),
      }
    }
  }

  for (const signal of automationResult.triggeredEntries) {
    const context = contextByStock.get(String(signal.stockId))
    if (!context) continue
    advancedTrading = {
      ...advancedTrading,
      monitorEvents: appendStrategyMonitorEvent(advancedTrading.monitorEvents, {
        id: `${signal.id}:triggered`,
        strategyId: signal.id,
        tick: input.tick,
        type: 'triggered',
        message: `Conditional ${signal.side.toUpperCase()} entry triggered at ${signal.triggeredPricePaise} paise`,
      }),
    }
    submitAutomatedOrder(signal.id, signal.stockId, signal.side, signal.quantity, 'entry')
  }

  for (const signal of automationResult.triggeredExits) {
    advancedTrading = {
      ...advancedTrading,
      monitorEvents: appendStrategyMonitorEvent(advancedTrading.monitorEvents, {
        id: `${signal.id}:triggered`,
        strategyId: signal.id,
        tick: input.tick,
        type: 'triggered',
        message: `Scheduled exit triggered`,
      }),
    }
    submitAutomatedOrder(signal.id, signal.stockId, 'sell', signal.quantity, 'exit')
  }

  for (const strategy of advancedTrading.strategies) {
    const context = contextByStock.get(String(strategy.stockId))
    if (!context) continue
    const signal = evaluateStrategy(strategy, context)
    if (!signal) continue
    advancedTrading = {
      ...advancedTrading,
      strategies: advancedTrading.strategies.map((item) => item.id === strategy.id
        ? { ...item, lastTriggeredAt: input.tick }
        : item),
      monitorEvents: appendStrategyMonitorEvent(advancedTrading.monitorEvents, {
        id: `${strategy.id}:${input.tick}:triggered`,
        strategyId: strategy.id,
        tick: input.tick,
        type: 'triggered',
        notionalPaise: signal.notionalPaise,
        message: `${signal.side.toUpperCase()} strategy signal at ${signal.referencePricePaise} paise`,
      }),
    }
    submitAutomatedOrder(strategy.id, signal.stockId, signal.side, signal.quantity, 'strategy')
  }

  const riskContext = getControllerRiskContext(
    { ...input.state, game: input.game, tradingAccount, advancedTrading },
    0,
  )
  const riskDecision = evaluateRiskControls(advancedTrading.riskConfig, riskContext)
  advancedTrading = {
    ...advancedTrading,
    tradingHalted: riskDecision.halted,
    haltReasons: riskDecision.halted ? riskDecision.reasons : [],
  }
  return { tradingAccount, advancedTrading }
}

export function playSimulation(state: SimulationControllerState): SimulationControllerState {
  if (state.isPlaying) return state
  return { ...state, isPlaying: true }
}

export function pauseSimulation(state: SimulationControllerState): SimulationControllerState {
  if (!state.isPlaying) return state
  return { ...state, isPlaying: false }
}

export function setSimulationSpeed(
  state: SimulationControllerState,
  speed: SimulationSpeed,
): SimulationControllerState {
  if (!SIMULATION_SPEEDS.includes(speed)) {
    throw new RangeError(`Unsupported simulation speed: ${speed}`)
  }
  if (state.speed === speed) return state
  return { ...state, speed }
}

function getUnderlyingData(
  game: GameState,
  account: OptionsTradingAccount,
  riskFreeRate = 0.06,
): { prices: UnderlyingSettlementPrice[]; markets: UnderlyingRiskMarket[] } {
  const openPositions = account.optionPositions.filter((position) => position.status === 'open')
  const neededIds = new Set(openPositions.map((position) => position.contract.underlyingStockId))
  const prices = game.quotes.map((quote) => ({
    underlyingStockId: quote.stockId,
    pricePaise: rupeesToPaise(quote.price),
  }))
  const markets = [...neededIds].map((underlyingStockId) => {
    const quote = game.quotes.find((item) => item.stockId === underlyingStockId)
    const stock = game.stocks.find((item) => item.id === underlyingStockId)
    if (!quote || !stock) {
      throw new Error(`Underlying stock not found: ${String(underlyingStockId)}`)
    }
    if (!Number.isFinite(stock.annualVol) || stock.annualVol <= 0) {
      throw new Error(`Underlying volatility is invalid for stock ${underlyingStockId}`)
    }
    return {
      underlyingStockId,
      spotPricePaise: rupeesToPaise(quote.price),
      annualVolatility: stock.annualVol,
      riskFreeRate,
    }
  })
  return { prices, markets }
}

/**
 * Synchronize the stock account into the options account, process expiry,
 * mark open positions, fund margin and liquidate only if square-off is required.
 */
function processControllerOptions(
  accountInput: SquareOffManagedAccount,
  game: GameState,
  atTick: number,
  config: ControllerOptionsConfig,
): SquareOffManagedAccount {
  let account: SquareOffManagedAccount = {
    ...accountInput,
    wallet: accountInput.wallet,
    portfolio: accountInput.portfolio,
  }
  const { prices } = getUnderlyingData(game, account)
  const expiry = processOptionExpiries(account, prices, atTick)
  account = {
    ...account,
    ...expiry.account,
    marginEvents: account.marginEvents,
    lastMarginStatus: account.lastMarginStatus,
    forcedSquareOffEvents: account.forcedSquareOffEvents,
  }

  const openPositions = account.optionPositions.filter((position) => position.status === 'open')
  if (openPositions.length === 0) return account

  const { markets } = getUnderlyingData(game, account)
  const marks: OptionPositionMark[] = openPositions.map((position) => {
    const stock = game.stocks.find((item) => item.id === position.contract.underlyingStockId)
    const quote = game.quotes.find((item) => item.stockId === position.contract.underlyingStockId)
    if (!stock || !quote) {
      throw new Error(`Underlying stock not found: ${String(position.contract.underlyingStockId)}`)
    }
    const marketQuote = priceOptionContract(
      position.contract,
      {
        underlyingPricePaise: rupeesToPaise(quote.price),
        annualizedVolatility: stock.annualVol,
        riskFreeRate: config.riskFreeRate,
      },
      atTick,
    )
    if (marketQuote.status !== 'active') {
      throw new Error(`Expired option position was not settled: ${position.positionId}`)
    }
    return {
      positionId: position.positionId,
      markPremiumPaise: marketQuote.midPricePaise,
      bidPricePaise: marketQuote.bidPricePaise ?? undefined,
      askPricePaise: marketQuote.askPricePaise ?? undefined,
    }
  })

  const margin = manageOptionsMargin(
    account,
    marks,
    markets.map((market) => ({ ...market, riskFreeRate: config.riskFreeRate })),
    atTick,
    config.riskConfig,
  )
  account = { ...margin.account, forcedSquareOffEvents: account.forcedSquareOffEvents }

  if (margin.status === 'square-off-required') {
    const squareOff = processOptionsForcedSquareOff(
      account,
      marks,
      markets.map((market) => ({ ...market, riskFreeRate: config.riskFreeRate })),
      atTick,
      `controller-squareoff`,
      config.riskConfig,
    )
    account = squareOff.account
  }
  return account
}

/**
 * Advance the simulation minute by minute. Expiry is checked after each clock
 * advance (including the transition to 15:30), while risk is marked on each
 * trading minute. Stock automation and order processing retain their order.
 */
export function advanceControllerByMinutes(
  state: SimulationControllerState,
  minutes: number,
): SimulationControllerState {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    throw new RangeError('minutes must be a non-negative safe integer')
  }
  if (minutes === 0) return state

  let game = state.game
  let history = state.history
  let tradingAccount = state.tradingAccount
  let optionsAccount = state.optionsAccount
  let optionOrders = state.optionOrders
  let reservedOptionCashByOrder = state.reservedOptionCashByOrder
  let reservedOptionMarginByOrder = state.reservedOptionMarginByOrder
  let advancedTrading = state.advancedTrading ?? createAdvancedTradingState(DEFAULT_RISK_CONTROL_CONFIG, DEFAULT_TRANSACTION_CHARGE_CONFIG)
  const optionsConfig = state.optionsConfig ?? DEFAULT_CONTROLLER_OPTIONS_CONFIG

  for (let i = 0; i < minutes; i++) {
    const processedTick = game.tick
    game = advanceGameMinutes(game, 1)

    if (marketPhase(processedTick, game.calendarSeed) === 'open') {
      const advancedResult = processAdvancedStockRules({
        state: { ...state, game, history, tradingAccount, advancedTrading },
        game,
        history,
        tradingAccount,
        advancedTrading,
        tick: processedTick,
      })
      tradingAccount = advancedResult.tradingAccount
      advancedTrading = advancedResult.advancedTrading

      const snapshots = game.quotes.map((quote) => ({
        stockId: quote.stockId,
        pricePaise: rupeesToPaise(quote.price),
        tick: processedTick,
      }))
      const automationResult = processTradingAutomations(tradingAccount, snapshots)
      tradingAccount = automationResult.account
      const executionQuotes = snapshots.map(({ stockId, pricePaise }) => {
        const stock = game.stocks.find((item) => item.id === stockId)
        const quote = game.quotes.find((item) => item.stockId === stockId)
        if (!stock || !quote) return { stockId, pricePaise }
        const limits = circuitLimits(quote.prevClose, stock.circuitBand, stock.tickSize)
        return {
          stockId,
          pricePaise,
          maxBuyPricePaise: rupeesToPaise(limits.upper),
          minSellPricePaise: rupeesToPaise(limits.lower),
          depth: generateMarketDepth(game.seed, stock, pricePaise, processedTick),
        }
      })
      const previousChargeCount = tradingAccount.chargeLedger?.length ?? 0
      const executionResult = processTradingOrders(
        tradingAccount,
        executionQuotes,
        processedTick,
      )
      tradingAccount = executionResult.account
      const automatedFillsByOrder = new Map<string, typeof executionResult.fills>()
      for (const fill of executionResult.fills) {
        if (!fill.orderId.startsWith('AUTO:')) continue
        const bucket = automatedFillsByOrder.get(fill.orderId) ?? []
        bucket.push(fill)
        automatedFillsByOrder.set(fill.orderId, bucket)
      }
      for (const [orderId, fills] of automatedFillsByOrder) {
        const strategyId = orderId.split(':')[1] ?? 'automation'
        const order = tradingAccount.orders.find((item) => item.id === orderId)
        advancedTrading = {
          ...advancedTrading,
          monitorEvents: appendStrategyMonitorEvent(advancedTrading.monitorEvents, {
            id: `${orderId}:execution:${processedTick}`,
            strategyId,
            tick: processedTick,
            type: order?.status === 'filled' ? 'filled' : 'partial-fill',
            orderId,
            notionalPaise: fills.reduce((sum, fill) => sum + fill.notionalPaise, 0),
            message: `${fills.reduce((sum, fill) => sum + fill.quantity, 0)} shares executed`,
          }),
        }
      }
      const newChargeRecords = (tradingAccount.chargeLedger ?? []).slice(previousChargeCount)
      if (newChargeRecords.length > 0) {
        advancedTrading = {
          ...advancedTrading,
          chargeLedger: [...advancedTrading.chargeLedger, ...newChargeRecords],
        }
      }
    }

    if (optionsAccount) {
      // The stock engine owns shared wallet/portfolio/order state. Copy its
      // latest values into the options extension before processing options.
      optionsAccount = {
        ...optionsAccount,
        ...tradingAccount,
        optionPositions: optionsAccount.optionPositions,
        optionSettlements: optionsAccount.optionSettlements,
        settlementStyle: optionsAccount.settlementStyle,
        settledOptionPositionIds: optionsAccount.settledOptionPositionIds,
        optionRealisedPnlPaise: optionsAccount.optionRealisedPnlPaise,
        optionTradeLedger: optionsAccount.optionTradeLedger,
        marginEvents: optionsAccount.marginEvents ?? [],
        lastMarginStatus: optionsAccount.lastMarginStatus ?? null,
        forcedSquareOffEvents: optionsAccount.forcedSquareOffEvents ?? [],
      }
      optionsAccount = processControllerOptions(optionsAccount, game, game.tick, optionsConfig)
      tradingAccount = optionsAccount
      if (marketPhase(processedTick, game.calendarSeed) === 'open') {
        const orderState = processControllerOptionOrders({
          ...state,
          game,
          tradingAccount,
          optionsAccount,
          advancedTrading,
          optionOrders,
          reservedOptionCashByOrder,
          reservedOptionMarginByOrder,
        }, processedTick)
        optionsAccount = orderState.optionsAccount
        tradingAccount = orderState.tradingAccount
        optionOrders = orderState.optionOrders
        reservedOptionCashByOrder = orderState.reservedOptionCashByOrder
        reservedOptionMarginByOrder = orderState.reservedOptionMarginByOrder
        advancedTrading = orderState.advancedTrading ?? advancedTrading
        advancedTrading = reconcileOptionStrategyPlans(advancedTrading, optionOrders, processedTick)
      }
    }

    history = recordMarketSnapshot(history, game, processedTick)

    const snapshotState: SimulationControllerState = {
      ...state, game, history, tradingAccount, optionsAccount, optionOrders,
      reservedOptionCashByOrder, reservedOptionMarginByOrder, advancedTrading,
    }
    const stockMarks = Object.values(tradingAccount.portfolio.holdings).map((holding) => {
      const quote = game.quotes.find((item) => item.stockId === holding.stockId)
      if (!quote) throw new Error(`Missing quote for held stock ${String(holding.stockId)}`)
      return {
        stockId: holding.stockId,
        quantity: holding.quantity,
        averageCostPaise: Math.round(holding.totalCostPaise / holding.quantity),
        markPricePaise: rupeesToPaise(quote.price),
      }
    })
    const optionMarks = (optionsAccount?.optionPositions ?? [])
      .filter((position) => position.status === 'open')
      .flatMap((position) => {
        const mark = getControllerOptionQuote(snapshotState, position.contract)
        if (mark.status !== 'active') return []
        const quantity = position.lots * position.contract.lotSize
        if (!Number.isSafeInteger(quantity)) throw new Error(`Option mark quantity exceeds safe integer limits: ${position.positionId}`)
        return [{
          positionId: position.positionId,
          quantity,
          averageEntryPremiumPaise: position.averageEntryPremiumPaise ?? 0,
          markPremiumPaise: mark.premiumPaise,
          side: position.side,
        }]
      })
    const previousPeak = advancedTrading.equitySnapshots.reduce(
      (peak, item) => Math.max(peak, item.equityPaise),
      0,
    )
    const equitySnapshot = createEquitySnapshot({
      tick: processedTick,
      cashBalancePaise: tradingAccount.wallet.cashBalancePaise,
      stockMarks,
      optionMarks,
      realisedPnlPaise: tradingAccount.portfolio.realisedPnlPaise + (optionsAccount?.optionRealisedPnlPaise ?? 0),
      previousPeakEquityPaise: previousPeak > 0 ? previousPeak : undefined,
    })
    advancedTrading = {
      ...advancedTrading,
      equitySnapshots: appendEquitySnapshot(advancedTrading.equitySnapshots, equitySnapshot),
    }
  }

  return { ...state, game, history, tradingAccount, optionsAccount, optionOrders, reservedOptionCashByOrder, reservedOptionMarginByOrder, advancedTrading }
}

export function advanceSimulationFrame(state: SimulationControllerState): SimulationControllerState {
  if (!state.isPlaying) return state
  return advanceControllerByMinutes(state, state.speed)
}

export function skipSimulationMinutes(
  state: SimulationControllerState,
  minutes: number,
): SimulationControllerState {
  return advanceControllerByMinutes(state, minutes)
}
