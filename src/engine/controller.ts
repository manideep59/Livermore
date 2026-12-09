import type { GameState } from './state'
import { advanceMinutes as advanceGameMinutes } from './step'
import { marketPhase } from './clock'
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
import { releaseReservedCash } from './trading/wallet'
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
  /** Required for close-long/close-short. */
  positionId?: string
}

export interface SimulationControllerState {
  game: GameState
  history: MarketHistory
  tradingAccount: TradingAccount
  /** Present only after options have been attached to this game profile. */
  optionsAccount?: SquareOffManagedAccount
  optionsConfig?: ControllerOptionsConfig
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

/** Build a theoretical execution quote from the current simulated market. */
function getControllerOptionQuote(
  state: SimulationControllerState,
  contract: OptionContract,
): { premiumPaise: number; status: 'active' | 'expired' } {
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
    return { premiumPaise: 0, status: 'expired' }
  }
  return {
    premiumPaise: Math.max(1, Math.round(marketQuote.valuation.theoretical.theoreticalPricePaise)),
    status: 'active',
  }
}

/**
 * Execute an option trade at the current simulated theoretical premium.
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
  const executionQuote = {
    contractId: request.contract.id,
    premiumPaise: quote.premiumPaise,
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
      markPremiumPaise: Math.max(1, Math.round(marketQuote.valuation.theoretical.theoreticalPricePaise)),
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
      const executionResult = processTradingOrders(
        tradingAccount,
        snapshots.map(({ stockId, pricePaise }) => ({ stockId, pricePaise })),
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
    }

    history = recordMarketSnapshot(history, game, processedTick)
  }

  return { ...state, game, history, tradingAccount, optionsAccount }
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
