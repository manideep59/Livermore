/**
 * Game clock. Time is a single integer: a "tick" = one simulated minute,
 * counted from midnight IST on GAME_EPOCH (a Monday). No timezone library needed
 * because the whole game lives in IST.
 */
import { hashToUnit } from './rng'
 
export type Tick = number
 
// Epoch: Monday, 5 Jan 2026, 00:00 IST
const EPOCH_UTC_MS = Date.UTC(2026, 0, 5)
export const MINUTES_PER_DAY = 1440
 
// NSE equity session, in minutes after midnight
export const PRE_OPEN_START = 9 * 60 // 09:00
export const PRE_OPEN_END = 9 * 60 + 8 // 09:08
export const MARKET_OPEN = 9 * 60 + 15 // 09:15
export const SQUARE_OFF = 15 * 60 + 20 // 15:20 (intraday auto square-off)
export const MARKET_CLOSE = 15 * 60 + 30 // 15:30
export const TRADING_MINUTES_PER_DAY = MARKET_CLOSE - MARKET_OPEN // 375
 
/** Fixed national holidays that fall on weekdays are closed. [month 1-12, day] */
const FIXED_HOLIDAYS: ReadonlyArray<[number, number]> = [
  [1, 26], // Republic Day
  [8, 15], // Independence Day
  [10, 2], // Gandhi Jayanti
  [12, 25], // Christmas
]
/** Extra random closures (festivals etc.), chance per weekday. Seeded. */
const RANDOM_HOLIDAY_CHANCE = 0.02
 
export interface ClockParts {
  dayIndex: number // days since epoch
  minuteOfDay: number // 0..1439
  weekday: number // 0 = Monday ... 6 = Sunday
  year: number
  month: number // 1-12
  day: number // 1-31
  hour: number
  minute: number
}
 
export function tickToParts(tick: Tick): ClockParts {
  const dayIndex = Math.floor(tick / MINUTES_PER_DAY)
  const minuteOfDay = tick - dayIndex * MINUTES_PER_DAY
  const d = new Date(EPOCH_UTC_MS + dayIndex * 86_400_000)
  return {
    dayIndex,
    minuteOfDay,
    weekday: ((dayIndex % 7) + 7) % 7,
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: Math.floor(minuteOfDay / 60),
    minute: minuteOfDay % 60,
  }
}
 
/** Build a tick from a calendar date and time (IST). */
export function makeTick(year: number, month: number, day: number, hour = 0, minute = 0): Tick {
  const dayIndex = Math.round((Date.UTC(year, month - 1, day) - EPOCH_UTC_MS) / 86_400_000)
  return dayIndex * MINUTES_PER_DAY + hour * 60 + minute
}
 
export function isWeekend(dayIndex: number): boolean {
  const wd = ((dayIndex % 7) + 7) % 7
  return wd >= 5
}
 
export function isHoliday(dayIndex: number, seed: number): boolean {
  if (isWeekend(dayIndex)) return false // weekends are handled separately
  const p = tickToParts(dayIndex * MINUTES_PER_DAY)
  if (FIXED_HOLIDAYS.some(([m, d]) => m === p.month && d === p.day)) return true
  return hashToUnit(seed, 7919, dayIndex) < RANDOM_HOLIDAY_CHANCE
}
 
export function isTradingDay(dayIndex: number, seed: number): boolean {
  return !isWeekend(dayIndex) && !isHoliday(dayIndex, seed)
}
 
export type MarketPhase = 'closed' | 'pre-open' | 'open' | 'post-close'
 
export function marketPhase(tick: Tick, seed: number): MarketPhase {
  const { dayIndex, minuteOfDay } = tickToParts(tick)
  if (!isTradingDay(dayIndex, seed)) return 'closed'
  if (minuteOfDay >= PRE_OPEN_START && minuteOfDay < PRE_OPEN_END) return 'pre-open'
  if (minuteOfDay >= MARKET_OPEN && minuteOfDay < MARKET_CLOSE) return 'open'
  if (minuteOfDay >= MARKET_CLOSE) return 'post-close'
  return 'closed'
}
 
export function isMarketOpen(tick: Tick, seed: number): boolean {
  return marketPhase(tick, seed) === 'open'
}
 
/** First trading day strictly after the given day index. */
export function nextTradingDay(dayIndex: number, seed: number): number {
  let d = dayIndex + 1
  while (!isTradingDay(d, seed)) d++
  return d
}
 
/** The next tick at which the market opens (09:15), strictly after `tick`. */
export function nextMarketOpen(tick: Tick, seed: number): Tick {
  const { dayIndex, minuteOfDay } = tickToParts(tick)
  if (isTradingDay(dayIndex, seed) && minuteOfDay < MARKET_OPEN) {
    return dayIndex * MINUTES_PER_DAY + MARKET_OPEN
  }
  return nextTradingDay(dayIndex, seed) * MINUTES_PER_DAY + MARKET_OPEN
}
 
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
 
/** e.g. "Mon, 05 Jan 2026, 09:15" */
export function formatIST(tick: Tick): string {
  const p = tickToParts(tick)
  const dd = String(p.day).padStart(2, '0')
  const hh = String(p.hour).padStart(2, '0')
  const mm = String(p.minute).padStart(2, '0')
  return `${WEEKDAYS[p.weekday]}, ${dd} ${MONTHS[p.month - 1]} ${p.year}, ${hh}:${mm}`
}
 