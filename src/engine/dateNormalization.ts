export type NormalizedDateKind = 'calendar' | 'partial-calendar' | 'ambiguous-slash' | 'quarter' | 'weekday'

export interface NormalizedCalendarDate {
  kind: 'calendar'
  year: number
  month: number
  day: number
  isoKey: string
}

export interface NormalizedAmbiguousSlashDate {
  kind: 'ambiguous-slash'
  year: number
  first: number
  second: number
  isoKey: string
  candidates: [string, string]
}

export interface NormalizedPartialCalendarDate {
  kind: 'partial-calendar'
  month: number
  day: number
  isoKey: string
}

export interface NormalizedQuarterDate {
  kind: 'quarter'
  year: number
  quarter: number
  isoKey: string
}

export interface NormalizedWeekdayDate {
  kind: 'weekday'
  weekday: string
  isoKey: string
}

export type NormalizedDate =
  | NormalizedCalendarDate
  | NormalizedPartialCalendarDate
  | NormalizedAmbiguousSlashDate
  | NormalizedQuarterDate
  | NormalizedWeekdayDate

const MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
}

const WEEKDAYS = new Set([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
])

const MONTH_PATTERN = '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)'

function isValidCalendarDate(year: number | undefined, month: number, day: number): boolean {
  if (!Number.isInteger(month) || month < 1 || month > 12) return false
  if (!Number.isInteger(day) || day < 1 || day > 31) return false
  // Use leap year 2024 when year is omitted so "29 Feb" remains valid.
  const checkYear = year ?? 2024
  const probe = new Date(Date.UTC(checkYear, month - 1, day))
  return (
    probe.getUTCFullYear() === checkYear &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * Parses and normalizes explicit calendar dates, quarters, or weekdays from a
 * timeline wording without relying on naive string comparison.
 */
export function normalizeDateExpression(raw: string): NormalizedDate | undefined {
  const cleaned = raw
    .trim()
    .replace(/^(?:due by|no later than|live before|before|by|on)\s+/iu, '')
    .trim()

  const isoMatch = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})$/u)
  if (isoMatch) {
    const year = Number(isoMatch[1])
    const month = Number(isoMatch[2])
    const day = Number(isoMatch[3])
    if (!isValidCalendarDate(year, month, day)) return undefined
    return { kind: 'calendar', year, month, day, isoKey: `${year}-${pad2(month)}-${pad2(day)}` }
  }

  const slashMatch = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u)
  if (slashMatch) {
    const first = Number(slashMatch[1])
    const second = Number(slashMatch[2])
    const year = Number(slashMatch[3])

    const validAsDayMonth = isValidCalendarDate(year, second, first)
    const validAsMonthDay = isValidCalendarDate(year, first, second)

    if (!validAsDayMonth && !validAsMonthDay) return undefined

    if (validAsDayMonth && !validAsMonthDay) {
      return { kind: 'calendar', year, month: second, day: first, isoKey: `${year}-${pad2(second)}-${pad2(first)}` }
    }
    if (!validAsDayMonth && validAsMonthDay) {
      return { kind: 'calendar', year, month: first, day: second, isoKey: `${year}-${pad2(first)}-${pad2(second)}` }
    }
    if (first === second) {
      return { kind: 'calendar', year, month: first, day: second, isoKey: `${year}-${pad2(first)}-${pad2(second)}` }
    }
    return {
      kind: 'ambiguous-slash',
      year,
      first,
      second,
      isoKey: cleaned,
      candidates: [
        `${year}-${pad2(second)}-${pad2(first)}`,
        `${year}-${pad2(first)}-${pad2(second)}`,
      ],
    }
  }

  const dayMonthMatch = cleaned.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN})(?:,?\\s+(\\d{4}))?$`, 'iu'))
  if (dayMonthMatch) {
    const day = Number(dayMonthMatch[1])
    const month = MONTH_INDEX[(dayMonthMatch[2] ?? '').toLowerCase()]
    const year = dayMonthMatch[3] ? Number(dayMonthMatch[3]) : undefined
    if (month === undefined || !isValidCalendarDate(year, month, day)) return undefined
    return year !== undefined
      ? { kind: 'calendar', year, month, day, isoKey: `${year}-${pad2(month)}-${pad2(day)}` }
      : { kind: 'partial-calendar', month, day, isoKey: `--${pad2(month)}-${pad2(day)}` }
  }

  const monthDayMatch = cleaned.match(new RegExp(`^(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$`, 'iu'))
  if (monthDayMatch) {
    const month = MONTH_INDEX[(monthDayMatch[1] ?? '').toLowerCase()]
    const day = Number(monthDayMatch[2])
    const year = monthDayMatch[3] ? Number(monthDayMatch[3]) : undefined
    if (month === undefined || !isValidCalendarDate(year, month, day)) return undefined
    return year !== undefined
      ? { kind: 'calendar', year, month, day, isoKey: `${year}-${pad2(month)}-${pad2(day)}` }
      : { kind: 'partial-calendar', month, day, isoKey: `--${pad2(month)}-${pad2(day)}` }
  }

  const quarterMatch = cleaned.match(/^Q([1-4])\s+(\d{4})$/iu)
  if (quarterMatch) {
    const quarter = Number(quarterMatch[1])
    const year = Number(quarterMatch[2])
    return { kind: 'quarter', year, quarter, isoKey: `${year}-Q${quarter}` }
  }

  const lower = cleaned.toLowerCase()
  if (WEEKDAYS.has(lower)) {
    return { kind: 'weekday', weekday: lower, isoKey: lower }
  }

  return undefined
}

/**
 * Returns true when two normalized dates definitely represent the same target
 * date, false when they definitely differ, and undefined when incomparable.
 */
export function areNormalizedDatesEqual(first: NormalizedDate, second: NormalizedDate): boolean | undefined {
  if (first.kind === 'calendar' && second.kind === 'calendar') {
    return first.isoKey === second.isoKey
  }
  if (first.kind === 'partial-calendar' && second.kind === 'partial-calendar') {
    return first.month === second.month && first.day === second.day
  }
  if (
    (first.kind === 'calendar' && second.kind === 'partial-calendar') ||
    (first.kind === 'partial-calendar' && second.kind === 'calendar')
  ) {
    // If day/month differ they definitely conflict; if equal, assume compatible rather than false-positive.
    return first.month === second.month && first.day === second.day
  }
  if (first.kind === 'ambiguous-slash' && second.kind === 'ambiguous-slash') {
    if (first.isoKey === second.isoKey) return true
    const shareCandidate = first.candidates.some((item) => second.candidates.includes(item))
    return shareCandidate ? undefined : false
  }
  if (first.kind === 'ambiguous-slash' && second.kind === 'calendar') {
    return first.candidates.includes(second.isoKey) ? undefined : false
  }
  if (first.kind === 'calendar' && second.kind === 'ambiguous-slash') {
    return second.candidates.includes(first.isoKey) ? undefined : false
  }
  if (first.kind === 'quarter' && second.kind === 'quarter') {
    return first.isoKey === second.isoKey
  }
  if (first.kind === 'weekday' && second.kind === 'weekday') {
    return first.isoKey === second.isoKey
  }
  return undefined
}
