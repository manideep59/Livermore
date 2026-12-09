/**
 * Continuous options margin monitoring for Livermore.
 *
 * This is a pure, read-only monitor intended to be called after each market
 * update (or at a configured monitoring cadence). It does not reserve cash,
 * modify positions, or liquidate trades. Those actions belong to separate
 * account/controller modules.
 */
import type { Tick } from '../clock'
import type { OptionsRiskConfig, OptionsRiskReport, UnderlyingRiskMarket } from './optionsRisk'
import { calculateOptionsRisk, DEFAULT_OPTIONS_RISK_CONFIG } from './optionsRisk'
import type { OptionsTradingAccount } from './optionsExecution'
import { getAvailableCash } from './wallet'
import type { OptionPositionMark } from './optionsMargin'

export type OptionsRiskStatus = 'healthy' | 'warning' | 'margin-call' | 'square-off-required'

export interface OptionsMonitoringConfig {
  /** Warn when cash remaining after a margin top-up is below this share of required margin. */
  warningBufferRate: number
}

export const DEFAULT_OPTIONS_MONITORING_CONFIG: OptionsMonitoringConfig = {
  warningBufferRate: 0.2,
}

export interface MonitoredOptionPosition {
  positionId: string
  contractId: string
  side: 'long' | 'short'
  lots: number
  markPremiumPaise: number
  marketValuePaise: number
  marginReservedPaise: number
  worstScenarioLossPaise: number
}

export interface OptionsMonitoringReport {
  atTick: Tick
  status: OptionsRiskStatus
  riskReport: OptionsRiskReport
  requiredMarginPaise: number
  currentlyReservedMarginPaise: number
  marginShortfallPaise: number
  availableCashPaise: number
  cashAfterMarginTopUpPaise: number
  warningBufferRequiredPaise: number
  availableToOpenNewShortPaise: number
  squareOffRequired: boolean
  positions: MonitoredOptionPosition[]
}

function validateMonitoringConfig(config: OptionsMonitoringConfig): void {
  if (!Number.isFinite(config.warningBufferRate) || config.warningBufferRate < 0 || config.warningBufferRate > 5) {
    throw new Error('Warning buffer rate must be between 0 and 5')
  }
}

/**
 * Revalue all open option positions and return a margin-health snapshot.
 * Every open position must have exactly one current mark. The result is
 * observational: it never changes the account or wallet.
 */
export function monitorOptionsMargin(
  account: OptionsTradingAccount,
  marks: OptionPositionMark[],
  markets: UnderlyingRiskMarket[],
  atTick: Tick,
  riskConfig: OptionsRiskConfig = DEFAULT_OPTIONS_RISK_CONFIG,
  monitoringConfig: OptionsMonitoringConfig = DEFAULT_OPTIONS_MONITORING_CONFIG,
): OptionsMonitoringReport {
  if (!Number.isSafeInteger(atTick)) throw new Error('Monitoring tick must be a safe integer')
  validateMonitoringConfig(monitoringConfig)

  const openPositions = account.optionPositions.filter((position) => position.status === 'open')
  const marksById = new Map<string, number>()
  for (const mark of marks) {
    if (!mark.positionId.trim()) throw new Error('Position mark ID is required')
    if (!Number.isSafeInteger(mark.markPremiumPaise) || mark.markPremiumPaise <= 0) {
      throw new Error('Marked option premium must be a positive safe integer')
    }
    if (marksById.has(mark.positionId)) throw new Error(`Duplicate mark for position ${mark.positionId}`)
    marksById.set(mark.positionId, mark.markPremiumPaise)
  }

  const riskPositions = openPositions.map((position) => {
    const markPremiumPaise = marksById.get(position.positionId)
    if (markPremiumPaise === undefined) throw new Error(`Missing option mark for position ${position.positionId}`)
    return {
      positionId: position.positionId,
      contract: position.contract,
      side: position.side,
      lots: position.lots,
      markPremiumPaise,
    }
  })

  const riskReport = calculateOptionsRisk(riskPositions, markets, atTick, riskConfig)
  const shortPositions = openPositions.filter((position) => position.side === 'short')
  const requiredMarginPaise = shortPositions.length > 0 ? riskReport.totalMarginRequiredPaise : 0
  const currentlyReservedMarginPaise = shortPositions.reduce(
    (sum, position) => sum + (position.marginReservedPaise ?? 0),
    0,
  )
  if (!Number.isSafeInteger(currentlyReservedMarginPaise)) {
    throw new Error('Currently reserved option margin exceeds safe integer limits')
  }

  const marginShortfallPaise = Math.max(0, requiredMarginPaise - currentlyReservedMarginPaise)
  const availableCashPaise = getAvailableCash(account.wallet)
  if (!Number.isSafeInteger(availableCashPaise) || availableCashPaise < 0) {
    throw new Error('Wallet available cash is invalid')
  }
  const cashAfterMarginTopUpPaise = availableCashPaise - marginShortfallPaise
  const warningBufferRequiredPaise = Math.ceil(requiredMarginPaise * monitoringConfig.warningBufferRate)
  const squareOffRequired = cashAfterMarginTopUpPaise < 0
  const status: OptionsRiskStatus = squareOffRequired
    ? 'square-off-required'
    : marginShortfallPaise > 0
      ? 'margin-call'
      : availableCashPaise < warningBufferRequiredPaise
        ? 'warning'
        : 'healthy'

  const positionRisk = new Map(riskReport.positionResults.map((result) => [result.positionId, result]))
  const positions = openPositions.map((position) => {
    const markPremiumPaise = marksById.get(position.positionId) as number
    const quantity = position.lots * position.contract.lotSize
    const marketValuePaise = quantity * markPremiumPaise
    if (!Number.isSafeInteger(marketValuePaise)) throw new Error('Position market value exceeds safe integer limits')
    return {
      positionId: position.positionId,
      contractId: position.contract.id,
      side: position.side,
      lots: position.lots,
      markPremiumPaise,
      marketValuePaise,
      marginReservedPaise: position.side === 'short' ? position.marginReservedPaise ?? 0 : 0,
      worstScenarioLossPaise: positionRisk.get(position.positionId)?.worstScenarioLossPaise ?? 0,
    }
  })

  return {
    atTick,
    status,
    riskReport,
    requiredMarginPaise,
    currentlyReservedMarginPaise,
    marginShortfallPaise,
    availableCashPaise,
    cashAfterMarginTopUpPaise,
    warningBufferRequiredPaise,
    availableToOpenNewShortPaise: Math.max(0, cashAfterMarginTopUpPaise - warningBufferRequiredPaise),
    squareOffRequired,
    positions,
  }
}
