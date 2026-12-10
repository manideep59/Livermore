import type { GameState } from './state'
import { advanceMinutes as advanceGameMinutes } from './step'
import { marketPhase, type Tick } from './clock'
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
import type { OptionContract } from './options/contracts'
import { executeOptionTrade, type OptionTradeAction } from './trading/optionsTrading'
import { releaseReservedCash, reserveCash } from './trading/wallet'
import type { OptionSettlementStyle } from './options/settlement'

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
  /** Buy-order premium reservations, keyed by option order ID. */
  reservedOptionCashByOrder?: Record<string, number>
  /** Pending short-order margin reservations, keyed by option order ID. */
  reservedOptionMarginByOrder?: Record<string, number>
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

export function createSimulationController(
  game: GameState,
  history: MarketHistory = createMarketHistory(),
  tradingAccount: TradingAccount = createTradingAccount(
    createWallet('beginner'),
    createPortfolio(),
  ),
): SimulationControllerState {
  return { game, history, tradingAccount, isPlaying: false, speed: 1 }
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

  return {
    ...state,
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

  let optionsAccount = state.optionsAccount
  const reservations = { ...(state.reservedOptionCashByOrder ?? {}) }
  const marginReservations = { ...(state.reservedOptionMarginByOrder ?? {}) }
  if (request.side === 'buy') {
    const reserveAmount = quantity * request.limitPricePaise
    if (!Number.isSafeInteger(reserveAmount)) throw new Error('Option order value exceeds safe integer limits')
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
    if (alreadyReserved + request.lots > target.lots) {
      throw new Error('Insufficient unreserved long option lots')
    }
  } else {
    const marginAmount = getControllerShortOrderMargin(
      state, request.contract, request.lots, request.orderId, request.positionId,
    )
    optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, marginAmount) }
    marginReservations[request.orderId] = marginAmount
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
    const newReservation = quantity * limitPricePaise
    if (!Number.isSafeInteger(newReservation)) throw new Error('Option order value exceeds safe integer limits')
    if (oldReservation > 0) {
      optionsAccount = { ...optionsAccount, wallet: releaseReservedCash(optionsAccount.wallet, oldReservation) }
    }
    optionsAccount = { ...optionsAccount, wallet: reserveCash(optionsAccount.wallet, newReservation) }
    cashReservations[orderId] = newReservation
  } else if (target.side === 'short') {
    const oldReservation = marginReservations[orderId] ?? 0
    if (oldReservation > 0) {
      optionsAccount = { ...optionsAccount, wallet: releaseReservedCash(optionsAccount.wallet, oldReservation) }
    }
    delete marginReservations[orderId]
    const stateWithoutOwnReservation: SimulationControllerState = {
      ...state,
      optionsAccount,
      tradingAccount: optionsAccount,
      reservedOptionMarginByOrder: marginReservations,
    }
    const newReservation = getControllerShortOrderMargin(
      stateWithoutOwnReservation, target.contract, lots, orderId, target.positionId,
    )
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
      const expected = order.remainingLots * order.contract.lotSize * order.limitPricePaise
      if (!Number.isSafeInteger(expected) || cash !== expected || margin !== 0) {
        throw new Error(`Option BUY reservation mismatch: ${order.id}`)
      }
    }
    if (isOpenOptionOrderStatus(order.status) && order.side === 'short' && (margin <= 0 || cash !== 0)) {
      throw new Error(`Option short-order margin reservation mismatch: ${order.id}`)
    }
    if (isOpenOptionOrderStatus(order.status) && order.side === 'sell') {
      if (cash !== 0 || margin !== 0) {
        throw new Error(`Option SELL order has an unexpected cash reservation: ${order.id}`)
      }
      const position = state.optionsAccount?.optionPositions.find((item) =>
        item.positionId === order.positionId && item.status === 'open'
        && item.side === 'long' && item.contract.id === order.contract.id)
      if (!position) throw new Error(`Option SELL order references no open long position: ${order.id}`)
    }
  }
  for (const orderId of Object.keys(state.reservedOptionCashByOrder ?? {})) {
    const order = orders.find((item) => item.id === orderId)
    if (!order || !isOpenOptionOrderStatus(order.status) || order.side !== 'buy') {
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
 * Estimate option-side executable quantity from the deterministic visible
 * depth of its underlying. A conservative share of the average displayed
 * bid/ask quantity is allocated to the option market, shared by contracts on
 * that underlying for the minute. This is a simulation assumption, not an
 * exchange feed.
 */
function getControllerOptionLiquidityUnits(
  state: SimulationControllerState,
  contract: OptionContract,
  processedTick: Tick,
): number {
  const stock = state.game.stocks.find((item) => item.id === contract.underlyingStockId)
  const quote = state.game.quotes.find((item) => item.stockId === contract.underlyingStockId)
  if (!stock || !quote) {
    throw new Error(`Underlying stock not found: ${String(contract.underlyingStockId)}`)
  }
  const depth = generateMarketDepth(
    state.game.seed,
    stock,
    rupeesToPaise(quote.price),
    processedTick,
  )
  // Options liquidity is a conservative allocation of visible underlying depth.
  // This preserves a shared, deterministic capacity across contracts on one underlying.
  return Math.floor(((depth.bidQuantity + depth.askQuantity) / 2) * 0.125)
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

function quoteUnderlyingPricePaise(state: SimulationControllerState, contract: OptionContract): number {
  const quote = state.game.quotes.find((item) => item.stockId === contract.underlyingStockId)
  if (!quote) throw new Error(`Underlying stock not found: ${String(contract.underlyingStockId)}`)
  return rupeesToPaise(quote.price)
}

function processControllerOptionOrders(
  state: SimulationControllerState,
  processedTick: Tick,
): SimulationControllerState {
  if (!state.optionsAccount || !(state.optionOrders ?? []).some((order) => isOpenOptionOrderStatus(order.status))) return state
  let working = state
  // All option contracts on the same underlying share one deterministic
  // liquidity budget for this simulated minute.
  const remainingLiquidityByUnderlying = new Map<number, number>()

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
    const referencePremiumPaise = order.side === 'buy' ? quote.askPricePaise : quote.bidPricePaise
    if (referencePremiumPaise === null) continue
    const executable = order.side === 'buy'
      ? referencePremiumPaise <= order.limitPricePaise
      : referencePremiumPaise >= order.limitPricePaise
    if (!executable) continue

    let liquidityUnits = remainingLiquidityByUnderlying.get(order.contract.underlyingStockId)
    if (liquidityUnits === undefined) {
      liquidityUnits = getControllerOptionLiquidityUnits(working, order.contract, processedTick)
      remainingLiquidityByUnderlying.set(order.contract.underlyingStockId, liquidityUnits)
    }
    // Near-ATM contracts receive a larger share of the underlying-derived
    // liquidity pool. Deep ITM/OTM and very short-dated contracts are thinner.
    const moneynessDistance = Math.abs(Math.log(quoteUnderlyingPricePaise(working, order.contract) / order.contract.strikePricePaise))
    const moneynessFactor = Math.max(0.25, 1 - Math.min(0.75, moneynessDistance * 2))
    const expiryFactor = quote.timeToExpiryYears <= 1 / (365 * 24) ? 0.75 : 1
    const contractCapacity = Math.floor(liquidityUnits * moneynessFactor * expiryFactor)
    const availableLots = Math.floor(Math.min(liquidityUnits, contractCapacity) / order.contract.lotSize)
    if (availableLots <= 0) continue
    const fillLots = Math.min(order.remainingLots, availableLots)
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

      if (order.side === 'buy') {
        if (reservedCash <= 0) throw new Error(`Option BUY reservation missing: ${order.id}`)
        account = { ...account, wallet: releaseReservedCash(account.wallet, reservedCash) }
        delete cashReservations[order.id]
      } else if (order.side === 'short') {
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
      if (remainingLots > 0 && order.side === 'buy') {
        const remainingCash = remainingLots * order.contract.lotSize * order.limitPricePaise
        if (!Number.isSafeInteger(remainingCash)) throw new Error(`Option BUY remainder reservation exceeds safe integer limits: ${order.id}`)
        const nextAccount = candidate.optionsAccount!
        const reservedAccount = { ...nextAccount, wallet: reserveCash(nextAccount.wallet, remainingCash) }
        candidate = {
          ...candidate,
          optionsAccount: reservedAccount,
          tradingAccount: reservedAccount,
          reservedOptionCashByOrder: { ...(candidate.reservedOptionCashByOrder ?? {}), [order.id]: remainingCash },
        }
      } else if (remainingLots > 0 && order.side === 'short') {
        const pendingPositionId = order.positionId ?? stablePositionId
        const remainingMargin = getControllerShortOrderMargin(
          candidate, order.contract, remainingLots, order.id, pendingPositionId,
        )
        const nextAccount = candidate.optionsAccount!
        const reservedAccount = { ...nextAccount, wallet: reserveCash(nextAccount.wallet, remainingMargin) }
        candidate = {
          ...candidate,
          optionsAccount: reservedAccount,
          tradingAccount: reservedAccount,
          reservedOptionMarginByOrder: { ...(candidate.reservedOptionMarginByOrder ?? {}), [order.id]: remainingMargin },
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
      remainingLiquidityByUnderlying.set(
        order.contract.underlyingStockId,
        liquidityUnits - fillQuantity,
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
  const optionsConfig = state.optionsConfig ?? DEFAULT_CONTROLLER_OPTIONS_CONFIG

  for (let i = 0; i < minutes; i++) {
    const processedTick = game.tick
    game = advanceGameMinutes(game, 1)

    if (marketPhase(processedTick, game.calendarSeed) === 'open') {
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
      const executionResult = processTradingOrders(
        tradingAccount,
        executionQuotes,
        processedTick,
      )
      tradingAccount = executionResult.account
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
          optionOrders,
          reservedOptionCashByOrder,
          reservedOptionMarginByOrder,
        }, processedTick)
        optionsAccount = orderState.optionsAccount
        tradingAccount = orderState.tradingAccount
        optionOrders = orderState.optionOrders
        reservedOptionCashByOrder = orderState.reservedOptionCashByOrder
        reservedOptionMarginByOrder = orderState.reservedOptionMarginByOrder
      }
    }

    history = recordMarketSnapshot(history, game, processedTick)
  }

  return { ...state, game, history, tradingAccount, optionsAccount, optionOrders, reservedOptionCashByOrder, reservedOptionMarginByOrder }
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
