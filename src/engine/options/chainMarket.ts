import type { OptionContract } from './contracts'
import type { Tick } from '../clock'
import {
  priceOptionContracts,
} from './market'
import type { OptionMarketConditions, OptionMarketQuote } from './market'

export interface OptionChainMarketInput {
  contracts: OptionContract[]
  /** Current underlying prices keyed by the string form of stock ID, in paise. */
  underlyingPricesPaise: Record<string, number>
  /** Annualized volatility keyed by the string form of stock ID. */
  annualizedVolatilityByStock: Record<string, number>
  /** Shared continuously compounded annual risk-free rate. */
  riskFreeRate: number
  nowTick: Tick
}

export interface OptionChainMarketState {
  observedAtTick: Tick
  quotesByContractId: Record<string, OptionMarketQuote>
  activeContractIds: string[]
  expiredContractIds: string[]
}

function getConditions(
  stockId: number,
  input: OptionChainMarketInput,
): OptionMarketConditions {
  const key = String(stockId)
  const underlyingPricePaise = input.underlyingPricesPaise[key]
  const annualizedVolatility = input.annualizedVolatilityByStock[key]

  if (underlyingPricePaise === undefined) {
    throw new Error(`Missing underlying price for stock ${stockId}`)
  }
  if (annualizedVolatility === undefined) {
    throw new Error(`Missing annualized volatility for stock ${stockId}`)
  }

  return {
    underlyingPricePaise,
    annualizedVolatility,
    riskFreeRate: input.riskFreeRate,
  }
}

/**
 * Reprices a complete option chain using the latest simulated market inputs.
 *
 * The result is a fresh immutable snapshot. Expired contracts remain in the
 * snapshot at intrinsic value and are listed separately from active contracts;
 * settlement and removal from the tradable chain are handled by later modules.
 */
export function updateOptionChainMarket(
  input: OptionChainMarketInput,
): OptionChainMarketState {
  if (!Number.isSafeInteger(input.nowTick)) {
    throw new Error('Current simulation tick must be a safe integer')
  }
  if (!Number.isFinite(input.riskFreeRate) || input.riskFreeRate < 0) {
    throw new Error('Risk-free rate must be non-negative and finite')
  }

  const quotesByContractId: Record<string, OptionMarketQuote> = {}

  for (const contract of input.contracts) {
    if (quotesByContractId[contract.id]) {
      throw new Error(`Duplicate option contract ID: ${contract.id}`)
    }

    const conditions = getConditions(contract.underlyingStockId, input)
    const [quote] = priceOptionContracts([contract], conditions, input.nowTick)
    quotesByContractId[contract.id] = quote
  }

  const quotes = Object.values(quotesByContractId)
  const activeContractIds = quotes
    .filter((quote) => quote.status === 'active')
    .map((quote) => quote.contractId)
  const expiredContractIds = quotes
    .filter((quote) => quote.status === 'expired')
    .map((quote) => quote.contractId)

  return {
    observedAtTick: input.nowTick,
    quotesByContractId,
    activeContractIds,
    expiredContractIds,
  }
}

/**
 * Reprices an existing chain snapshot at a later simulation tick.
 * The previous snapshot is not mutated.
 */
export function refreshOptionChainMarket(
  previous: OptionChainMarketState,
  input: Omit<OptionChainMarketInput, 'contracts'> & {
    contracts: OptionContract[]
  },
): OptionChainMarketState {
  if (input.nowTick < previous.observedAtTick) {
    throw new Error('Cannot refresh an option chain with an earlier simulation tick')
  }
  return updateOptionChainMarket(input)
}
