/** Round to the nearest tick (₹0.05), avoiding floating-point dust. */
export function roundToTick(price: number, tick = 0.05): number {
  return Math.round(Math.round(price / tick) * tick * 100) / 100
}
const floorTick = (p: number, t: number) => Math.round(Math.floor(p / t + 1e-9) * t * 100) / 100
const ceilTick = (p: number, t: number) => Math.round(Math.ceil(p / t - 1e-9) * t * 100) / 100
 
export function circuitLimits(prevClose: number, band: number, tick = 0.05) {
  return {
    upper: floorTick(prevClose * (1 + band), tick),
    lower: ceilTick(prevClose * (1 - band), tick),
  }
}
 
/** Clamp a price into today's band around the previous close. */
export function applyCircuit(
  exact: number,
  prevClose: number,
  band: number,
  tick = 0.05,
): { exact: number; circuit: 'upper' | 'lower' | null } {
  const { upper, lower } = circuitLimits(prevClose, band, tick)
  if (exact >= upper) return { exact: upper, circuit: 'upper' }
  if (exact <= lower) return { exact: lower, circuit: 'lower' }
  return { exact, circuit: null }
}
 