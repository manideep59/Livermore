import { Rng } from '../rng'
import { roundToTick } from './circuits'
import { SECTORS, type CapTier, type Sector, type Stock } from './types'
 
const PREFIXES = [
  'Aurora', 'Meridian', 'Zenith', 'Kestrel', 'Solstice', 'Nimbus', 'Helix', 'Vertex', 'Cobalt', 'Lotus',
  'Banyan', 'Indus', 'Deccan', 'Malabar', 'Konkan', 'Nilgiri', 'Vindhya', 'Sahyadri', 'Kaveri', 'Aravali',
  'Narmada', 'Chambal', 'Godavari', 'Himadri', 'Tarang', 'Prism', 'Quantum', 'Falcon', 'Granite', 'Harbor',
  'Ironwood', 'Jasper', 'Lumen', 'Monsoon', 'Nexus', 'Opal', 'Pinnacle', 'Rivet', 'Summit', 'Tundra',
  'Aster', 'Bravura', 'Crescent', 'Dharma', 'Echelon', 'Frontier', 'Garnet', 'Horizon', 'Indigo', 'Juniper',
  'Keystone', 'Lumina', 'Mosaic', 'Northstar', 'Orchid', 'Paragon', 'Quarry', 'Redwood', 'Sterling', 'Trident',
]
 
const SECTOR_CFG: Record<Sector, { vol: number; beta: [number, number]; suffixes: string[] }> = {
  IT: { vol: 0.26, beta: [0.8, 1.1], suffixes: ['Infotech', 'Systems', 'Digital', 'Softworks'] },
  Banking: { vol: 0.24, beta: [1.0, 1.4], suffixes: ['Bank', 'Finance', 'Capital'] },
  Pharma: { vol: 0.25, beta: [0.5, 0.8], suffixes: ['Pharma', 'Labs', 'Healthcare'] },
  Energy: { vol: 0.28, beta: [0.9, 1.3], suffixes: ['Power', 'Energy', 'Petroleum'] },
  Auto: { vol: 0.28, beta: [1.0, 1.4], suffixes: ['Motors', 'Autoparts', 'Mobility'] },
  FMCG: { vol: 0.18, beta: [0.4, 0.7], suffixes: ['Foods', 'Consumer', 'Brands'] },
  Metals: { vol: 0.34, beta: [1.2, 1.7], suffixes: ['Steel', 'Metals', 'Alloys'] },
}
 
const TIER_CFG: Record<
  CapTier,
  { volMult: number; price: [number, number]; capCr: [number, number]; band: number; jumps: number }
> = {
  large: { volMult: 0.85, price: [800, 4000], capCr: [80_000, 500_000], band: 0.2, jumps: 3 },
  mid: { volMult: 1.0, price: [200, 1500], capCr: [15_000, 80_000], band: 0.1, jumps: 4 },
  small: { volMult: 1.45, price: [20, 400], capCr: [500, 10_000], band: 0.05, jumps: 6 },
}
 
function shuffle<T>(items: T[], rng: Rng): T[] {
  const a = items.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(0, i)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
 
const logUniform = (rng: Rng, lo: number, hi: number) => Math.exp(rng.range(Math.log(lo), Math.log(hi)))
 
/** Deterministic: same seed and count always give the same companies. */
export function generateStocks(seed: string | number, count = 25): Stock[] {
  if (count > PREFIXES.length) throw new Error(`count cannot exceed ${PREFIXES.length}`)
  const rng = new Rng(`${seed}:stocks`)
 
  const names = shuffle(PREFIXES, rng).slice(0, count)
  // Round-robin so every sector gets represented, then shuffle which stock gets which.
  const sectors = shuffle(Array.from({ length: count }, (_, i) => SECTORS[i % SECTORS.length]), rng)
 
  const generated = names.map((prefix, id) => {
    const sector = sectors[id]
    const sc = SECTOR_CFG[sector]
    const u = rng.next()
    const capTier: CapTier = u < 0.3 ? 'large' : u < 0.7 ? 'mid' : 'small'
    const tc = TIER_CFG[capTier]
    return {
      id,
      symbol: prefix.toUpperCase(),
      name: `${prefix} ${rng.pick(sc.suffixes)} Ltd`,
      sector,
      capTier,
      marketCapCr: Math.round(logUniform(rng, ...tc.capCr)),
      listingPrice: roundToTick(logUniform(rng, ...tc.price)),
      annualDrift: rng.range(0.04, 0.14),
      annualVol: sc.vol * tc.volMult * rng.range(0.9, 1.1),
      beta: rng.range(...sc.beta),
      circuitBand: tc.band,
      tickSize: 0.05,
      jumpsPerYear: tc.jumps,
    }
  })
  return generated.sort((a, b) => b.marketCapCr - a.marketCapCr).map((stock, id) => ({ ...stock, id }))
}
 