/**
 * Risk-reduction-based forced square-off for short option positions.
 *
 * This is an educational execution policy. It closes complete short positions
 * using the supplied executable ask prices (or mark fallback), prioritising risk reduction per
 * unit of buyback value. It does not model exchange liquidity, slippage, fees,
 * partial fills, or broker-specific liquidation rules.
 */
import type { Tick } from '../clock'
import type { UnderlyingRiskMarket, OptionsRiskConfig } from './optionsRisk'
import { DEFAULT_OPTIONS_RISK_CONFIG } from './optionsRisk'
import type { OptionPositionMark } from './optionsMargin'
import type { OptionsTradingAccount } from './optionsExecution'
import type { ManagedOptionsTradingAccount, OptionsMarginManagementResult, OptionsMarginEvent } from './optionsMarginManager'
import { manageOptionsMargin } from './optionsMarginManager'
import { releaseReservedCash } from './wallet'
import { executeOptionTrade } from './optionsTrading'

export interface OptionsSquareOffConfig {
  /** Maximum number of positions to close during one invocation. */
  maxPositionsPerPass: number
}

export const DEFAULT_OPTIONS_SQUARE_OFF_CONFIG: OptionsSquareOffConfig = {
  maxPositionsPerPass: 20,
}

export interface OptionsSquareOffEvent {
  id: string
  positionId: string
  contractId: string
  atTick: Tick
  lotsClosed: number
  premiumPaise: number
  buybackValuePaise: number
  realisedPnlPaise: number
  marginReleasedPaise: number
  riskReductionPaise: number
  reason: 'margin-shortfall'
}

export interface SquareOffManagedAccount extends ManagedOptionsTradingAccount {
  forcedSquareOffEvents: OptionsSquareOffEvent[]
}

export interface OptionsSquareOffResult {
  account: SquareOffManagedAccount
  marginManagement: OptionsMarginManagementResult
  events: OptionsSquareOffEvent[]
  positionsClosed: number
  remainingShortfallPaise: number
  squareOffComplete: boolean
}

function validateConfig(config: OptionsSquareOffConfig): void {
  if (!Number.isSafeInteger(config.maxPositionsPerPass) || config.maxPositionsPerPass <= 0) {
    throw new Error('Maximum positions per square-off pass must be a positive safe integer')
  }
}

function rankCandidates(
  report: OptionsMarginManagementResult['monitoring'],
  marks: OptionPositionMark[],
): Array<{ positionId: string; premiumPaise: number; riskReductionPaise: number; score: number }> {
  const premiumById = new Map(marks.map((mark) => [mark.positionId, mark.askPricePaise ?? mark.markPremiumPaise]))
  return report.positions
    .filter((position) => position.side === 'short')
    .map((position) => {
      const premiumPaise = premiumById.get(position.positionId)
      if (premiumPaise === undefined) throw new Error(`Missing executable mark for position ${position.positionId}`)
      const cost = position.marketValuePaise
      const riskReductionPaise = position.worstScenarioLossPaise
      return {
        positionId: position.positionId,
        premiumPaise,
        riskReductionPaise,
        score: cost > 0 ? riskReductionPaise / cost : riskReductionPaise,
      }
    })
    .sort((a, b) => b.score - a.score || b.riskReductionPaise - a.riskReductionPaise || a.positionId.localeCompare(b.positionId))
}

/**
 * Reconcile margin, then close risk-heavy short positions until the account is
 * funded or the configured per-pass liquidation limit is reached.
 *
 * Every close is a full-position market-style execution at the caller-supplied
 * current mark. Reserved margin for that position is released before the
 * buyback debit, allowing reserved collateral to fund the close. The normal
 * option execution function then records the trade and realised P&L.
 */
export function processOptionsForcedSquareOff(
  inputAccount: OptionsTradingAccount | SquareOffManagedAccount,
  marks: OptionPositionMark[],
  markets: UnderlyingRiskMarket[],
  atTick: Tick,
  tradeIdPrefix = 'forced-squareoff',
  riskConfig: OptionsRiskConfig = DEFAULT_OPTIONS_RISK_CONFIG,
  squareOffConfig: OptionsSquareOffConfig = DEFAULT_OPTIONS_SQUARE_OFF_CONFIG,
): OptionsSquareOffResult {
  if (!Number.isSafeInteger(atTick)) throw new Error('Square-off tick must be a safe integer')
  if (!tradeIdPrefix.trim()) throw new Error('Trade ID prefix is required')
  validateConfig(squareOffConfig)

  let account = inputAccount as SquareOffManagedAccount
  const existingEvents = account.forcedSquareOffEvents ?? []
  account = { ...account, forcedSquareOffEvents: existingEvents }
  let margin = manageOptionsMargin(account, marks, markets, atTick, riskConfig)
  account = { ...margin.account, forcedSquareOffEvents: existingEvents }

  const emitted: OptionsSquareOffEvent[] = []
  const alreadyAttempted = new Set<string>()
  let attempts = 0

  while (margin.status === 'square-off-required' && attempts < squareOffConfig.maxPositionsPerPass) {
    const candidate = rankCandidates(margin.monitoring, marks)
      .find((item) => !alreadyAttempted.has(item.positionId))
    if (!candidate) break
    alreadyAttempted.add(candidate.positionId)

    const position = account.optionPositions.find(
      (item) => item.positionId === candidate.positionId && item.status === 'open' && item.side === 'short',
    )
    if (!position) continue

    const marginToRelease = position.marginReservedPaise ?? 0
    let wallet = account.wallet
    if (marginToRelease > 0) wallet = releaseReservedCash(wallet, marginToRelease)
    const executableAccount: OptionsTradingAccount = {
      ...account,
      wallet,
      optionPositions: account.optionPositions.map((item) => item.positionId === position.positionId
        ? { ...item, marginReservedPaise: 0 }
        : item),
    }

    const tradeId = `${tradeIdPrefix}:${atTick}:${position.positionId}`
    const execution = executeOptionTrade(executableAccount, {
      tradeId,
      action: 'close-short',
      contract: position.contract,
      lots: position.lots,
      executedAtTick: atTick,
      quote: {
        contractId: position.contract.id,
        premiumPaise: candidate.premiumPaise,
        observedAtTick: atTick,
        status: 'active',
      },
      positionId: position.positionId,
    })

    const event: OptionsSquareOffEvent = {
      id: `square-off:${atTick}:${position.positionId}`,
      positionId: position.positionId,
      contractId: position.contract.id,
      atTick,
      lotsClosed: position.lots,
      premiumPaise: candidate.premiumPaise,
      buybackValuePaise: candidate.premiumPaise * position.lots * position.contract.lotSize,
      realisedPnlPaise: execution.fill.realisedPnlPaise,
      marginReleasedPaise: marginToRelease,
      riskReductionPaise: candidate.riskReductionPaise,
      reason: 'margin-shortfall',
    }
    if (!Number.isSafeInteger(event.buybackValuePaise)) throw new Error('Square-off buyback value exceeds safe integer limits')

    const priorIds = new Set((account.forcedSquareOffEvents ?? []).map((item) => item.id))
    if (!priorIds.has(event.id)) {
      emitted.push(event)
      account = {
        ...execution.account,
        marginEvents: (account.marginEvents ?? []) as OptionsMarginEvent[],
        lastMarginStatus: account.lastMarginStatus ?? null,
        forcedSquareOffEvents: [...(account.forcedSquareOffEvents ?? []), event],
      }
    } else {
    account = {
    ...execution.account,
    marginEvents: account.marginEvents ?? [],
    lastMarginStatus: account.lastMarginStatus ?? null,
    forcedSquareOffEvents: account.forcedSquareOffEvents ?? [],
        }
    }

    const remainingMarks = marks.filter((mark) => account.optionPositions.some(
      (item) => item.positionId === mark.positionId && item.status === 'open',
    ))
    margin = manageOptionsMargin(account, remainingMarks, markets, atTick, riskConfig)
    account = { ...margin.account, forcedSquareOffEvents: account.forcedSquareOffEvents ?? [] }
    attempts += 1
  }

  return {
    account,
    marginManagement: margin,
    events: emitted,
    positionsClosed: emitted.length,
    remainingShortfallPaise: margin.shortfallPaise,
    squareOffComplete: margin.status !== 'square-off-required',
  }
}
