export const SECTORS = ['IT', 'Banking', 'Pharma', 'Energy', 'Auto', 'FMCG', 'Metals'] as const
export type Sector = (typeof SECTORS)[number]
export type CapTier = 'large' | 'mid' | 'small'
 
/** Static facts about a company. Never changes during a game. */
export interface Stock {
  id: number // index into the stocks array
  symbol: string
  name: string
  sector: Sector
  capTier: CapTier
  marketCapCr: number // in ₹ crore
  listingPrice: number
  annualDrift: number // expected yearly return, e.g. 0.09
  annualVol: number // yearly volatility, e.g. 0.25
  beta: number // sensitivity to the market factor
  circuitBand: number // daily price band as a fraction, e.g. 0.10
  tickSize: number // ₹0.05
  jumpsPerYear: number // idiosyncratic jump frequency
}
 
/** Live, changing price data for one stock. Fully serializable. */
export interface Quote {
  stockId: number
  exact: number // unrounded hidden price (so tiny moves are not lost to tick rounding)
  price: number // what the player sees: exact rounded to the tick size
  prevClose: number
  dayOpen: number
  dayHigh: number
  dayLow: number
  volMult: number // GARCH-style variance multiplier (volatility clustering), mean ~1
  circuit: 'upper' | 'lower' | null
}
 
/** Knobs the regime engine (later) will turn. 1 and 0 = neutral. */
export interface MarketContext {
  regimeVol: number // multiplies every stock's volatility
  regimeDrift: number // extra annual drift, scaled by each stock's beta
}
 
export const NEUTRAL_CONTEXT: MarketContext = { regimeVol: 1, regimeDrift: 0 }
 