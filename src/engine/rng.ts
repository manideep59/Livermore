/**
 * Seeded, serializable random number generator (mulberry32).
 *
 * Rules for the whole engine:
 *  - NEVER use Math.random() inside src/engine.
 *  - The generator's state is a single number, so it can live inside GameState.
 */
 
/** Turn any string or number into a 32-bit unsigned integer seed. */
export function hashSeed(input: string | number): number {
  const str = String(input)
  let h = 1779033703 ^ str.length
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return (h ^ (h >>> 16)) >>> 0
}
 
/**
 * Stateless random value in [0, 1) from a seed and some numbers.
 * Same inputs always give the same output, regardless of call order.
 * Useful for "was day 142 a holiday?" or regenerating any single tick.
 */
export function hashToUnit(seed: number, ...parts: number[]): number {
  let h = seed >>> 0
  for (const p of parts) {
    h = Math.imul(h ^ (p | 0), 2654435761)
    h ^= h >>> 15
    h = Math.imul(h, 2246822507)
    h ^= h >>> 13
  }
  h = Math.imul(h ^ (h >>> 16), 3266489909)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
 
export class Rng {
  private s: number
 
  constructor(seed: string | number) {
    this.s = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed)
  }
 
  /** Save/restore point. Store this number in GameState. */
  getState(): number {
    return this.s
  }
  setState(state: number): void {
    this.s = state >>> 0
  }
 
  /** Uniform in [0, 1). */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0
    let t = this.s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
 
  /** Uniform in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next()
  }
 
  /** Integer in [min, max], both inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1))
  }
 
  /** True with probability p. */
  chance(p: number): boolean {
    return this.next() < p
  }
 
  /** Standard normal (mean 0, sd 1) via Box-Muller. Always uses exactly 2 draws. */
  normal(): number {
    const u1 = 1 - this.next() // avoid log(0)
    const u2 = this.next()
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  }
 
  /** Poisson-distributed count with mean lambda (fine for small lambda). */
  poisson(lambda: number): number {
    const limit = Math.exp(-lambda)
    let k = 0
    let p = 1
    do {
      k++
      p *= this.next()
    } while (p > limit)
    return k - 1
  }
 
  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)]
  }
}
 