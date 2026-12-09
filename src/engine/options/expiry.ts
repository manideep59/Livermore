import {
  MINUTES_PER_DAY,
  isTradingDay,
  tickToParts,
} from '../clock'

/**
 * Weekday numbering used by the simulation:
 * Monday = 0, Tuesday = 1, ..., Sunday = 6.
 *
 * The simulation's day index 0 is Monday, 5 January 2026.
 */
export type ExpiryKind = 'weekly' | 'monthly'

export interface OptionExpiry {
  /** Actual trading day on which the contract expires. */
  dayIndex: number
  /** Whether this is a regular weekly or monthly expiry. */
  kind: ExpiryKind
  /** Original scheduled weekday before any holiday adjustment. */
  scheduledDayIndex: number
}

export interface ExpiryCalendarConfig {
  calendarSeed: number
  /** Monday = 0 through Sunday = 6. */
  weeklyExpiryWeekday: number
  /** Include the last scheduled expiry weekday of each month. Defaults to true. */
  includeMonthlyExpiry?: boolean
}

/** Returns the simulation weekday: Monday 0 ... Sunday 6. */
export function getSimulationWeekday(dayIndex: number): number {
  if (!Number.isSafeInteger(dayIndex)) {
    throw new Error('Day index must be a safe integer')
  }
  return ((dayIndex % 7) + 7) % 7
}

function sameMonth(dayA: number, dayB: number): boolean {
  const a = tickToParts(dayA * MINUTES_PER_DAY)
  const b = tickToParts(dayB * MINUTES_PER_DAY)
  return a.year === b.year && a.month === b.month
}

/**
 * A nominal expiry that falls on a market holiday is moved backwards to the
 * previous trading day. The search is bounded to one calendar week.
 */
export function resolveExpiryTradingDay(
  scheduledDayIndex: number,
  calendarSeed: number,
): number {
  if (!Number.isSafeInteger(scheduledDayIndex)) {
    throw new Error('Scheduled expiry day index must be a safe integer')
  }

  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = scheduledDayIndex - offset
    if (isTradingDay(candidate, calendarSeed)) {
      return candidate
    }
  }

  throw new Error('Could not find a trading day near the scheduled expiry')
}

function isLastOccurrenceOfWeekday(dayIndex: number): boolean {
  return !sameMonth(dayIndex, dayIndex + 7)
}

/**
 * Generates weekly expiries over an inclusive day-index range.
 * Monthly expiry replaces the weekly label when both fall on the same date.
 * Holiday expiries roll backwards to the previous trading day.
 */
export function generateOptionExpiryCalendar(
  startDayIndex: number,
  endDayIndex: number,
  config: ExpiryCalendarConfig,
): OptionExpiry[] {
  if (!Number.isSafeInteger(startDayIndex) || !Number.isSafeInteger(endDayIndex)) {
    throw new Error('Expiry range must use safe integer day indices')
  }
  if (endDayIndex < startDayIndex) {
    throw new Error('Expiry range end must not be before its start')
  }
  if (
    !Number.isInteger(config.weeklyExpiryWeekday) ||
    config.weeklyExpiryWeekday < 0 ||
    config.weeklyExpiryWeekday > 6
  ) {
    throw new Error('Weekly expiry weekday must be between 0 (Monday) and 6 (Sunday)')
  }

  const includeMonthly = config.includeMonthlyExpiry ?? true
  const byActualDay = new Map<number, OptionExpiry>()

  // Look back one week so a holiday-adjusted expiry can still land in range.
  for (let scheduled = startDayIndex - 7; scheduled <= endDayIndex; scheduled += 1) {
    if (getSimulationWeekday(scheduled) !== config.weeklyExpiryWeekday) continue

    const actual = resolveExpiryTradingDay(scheduled, config.calendarSeed)
    if (actual < startDayIndex || actual > endDayIndex) continue

    const monthly = includeMonthly && isLastOccurrenceOfWeekday(scheduled)
    const existing = byActualDay.get(actual)

    byActualDay.set(actual, {
      dayIndex: actual,
      kind: monthly || existing?.kind === 'monthly' ? 'monthly' : 'weekly',
      scheduledDayIndex: monthly || !existing ? scheduled : existing.scheduledDayIndex,
    })
  }

  return [...byActualDay.values()].sort((a, b) => a.dayIndex - b.dayIndex)
}

/** Returns the expiry-day index for the next scheduled weekly expiry. */
export function getNextOptionExpiryDay(
  fromDayIndex: number,
  config: ExpiryCalendarConfig,
): number {
  const results = generateOptionExpiryCalendar(
    fromDayIndex,
    fromDayIndex + 14,
    config,
  )
  const next = results.find((expiry) => expiry.dayIndex >= fromDayIndex)
  if (!next) {
    throw new Error('Could not find the next option expiry')
  }
  return next.dayIndex
}
