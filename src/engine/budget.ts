import { validateEvidence } from './evidenceValidator.ts'
import type { RequestSegment } from './segmenter.ts'
import type { Evidence } from './types.ts'

export type SupportedCurrency = 'INR' | 'USD' | 'GBP' | 'EUR'

export type BudgetValidity = 'valid' | 'invalid-zero' | 'invalid-negative' | 'ambiguous-range'

export type BudgetScope = 'project-budget' | 'line-item' | 'historical' | 'unclear'

export interface BudgetExpression {
  raw: string
  currency: SupportedCurrency
  currencySource: 'explicit' | 'context-hint'
  validity: BudgetValidity
  scope: BudgetScope
  minAmount: number
  maxAmount: number
  evidence: Evidence
}

const CURRENCY_TOKEN_MAP: Readonly<Record<string, SupportedCurrency>> = {
  '₹': 'INR',
  inr: 'INR',
  rs: 'INR',
  'rs.': 'INR',
  rupee: 'INR',
  rupees: 'INR',
  '$': 'USD',
  usd: 'USD',
  dollar: 'USD',
  dollars: 'USD',
  '£': 'GBP',
  gbp: 'GBP',
  pound: 'GBP',
  pounds: 'GBP',
  '€': 'EUR',
  eur: 'EUR',
  euro: 'EUR',
  euros: 'EUR',
}

// Explicit unit tokens with mandatory word boundaries. Single-letter "L" must be
// uppercase to prevent ordinary lowercase words ("launch", "list", "last") from
// multiplying amounts by 100,000.
const UNIT_SOURCE = '(?:crores?|Crores?|CRORES?|crore|Crore|cr|CR|Cr|lakhs?|Lakhs?|LAKHS?|lakh|Lakh|lacs?|Lacs?|lac|Lac|L|k|K|m|M)'
const CURRENCY_PREFIX_SOURCE = '(?:₹|INR|inr|Rs\\.?|rs\\.?|\\$|USD|usd|£|GBP|gbp|€|EUR|eur)'
const CURRENCY_SUFFIX_SOURCE = '(?:INR|inr|USD|usd|GBP|gbp|EUR|eur|rupees?|dollars?|pounds?|euros?)'
const RANGE_SEP_SOURCE = '\\s*(?:-|–|—|\\bto\\b|\\bTO\\b)\\s*'

// Optional leading minus captures negative amounts verbatim so they can be rejected.
const PREFIX_CURRENCY_PATTERN = new RegExp(
  `(-|−)?(${CURRENCY_PREFIX_SOURCE})\\s*(-|−)?(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(${UNIT_SOURCE})\\b)?(?:${RANGE_SEP_SOURCE}(?:${CURRENCY_PREFIX_SOURCE})?\\s*(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(${UNIT_SOURCE})\\b)?)?`,
  'gu',
)

// Suffix currency requires an EXPLICIT separator for ranges (never "100 200 USD").
const SUFFIX_CURRENCY_PATTERN = new RegExp(
  `(-|−)?(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(${UNIT_SOURCE})\\b)?(?:${RANGE_SEP_SOURCE}(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(${UNIT_SOURCE})\\b)?)?\\s*(${CURRENCY_SUFFIX_SOURCE})\\b`,
  'gu',
)

// Unambiguous Indian unit expressions near a budget keyword ("15-20 L", "10-15 lakhs", "1.5 crores").
const INDIAN_UNIT_PATTERN = new RegExp(
  `(-|−)?(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(${UNIT_SOURCE})\\b)?${RANGE_SEP_SOURCE}(\\d[\\d,]*(?:\\.\\d+)?)\\s*(crores?|crore|cr|lakhs?|lakh|lacs?|lac|L)\\b|(-|−)?(\\d[\\d,]*(?:\\.\\d+)?)\\s*(crores?|crore|cr|lakhs?|lakh|lacs?|lac)\\b`,
  'giu',
)

// Detects malformed adjacent numbers before a currency token ("100 200 USD") without merging them into a range.
const ADJACENT_NUMBER_CURRENCY_PATTERN = new RegExp(
  `\\b(\\d[\\d,]*(?:\\.\\d+)?)\\s+(\\d[\\d,]*(?:\\.\\d+)?)\\s+(${CURRENCY_SUFFIX_SOURCE})\\b`,
  'giu',
)

// Bare numeric amount near explicit budget keyword; resolves ONLY when currencyHint is supplied.
const CONTEXT_BARE_BUDGET_PATTERN = /\b(?:budget|total\s+budget|overall\s+budget)\s*(?:is|of|:|=|around|about|~)\s*(-|−)?(\d[\d,]*(?:\.\d+)?)(?:\s*(?:-|–|—|\bto\b)\s*(\d[\d,]*(?:\.\d+)?))?(?![\d.,]*\s*(?:₹|INR|Rs\.?|\$|USD|£|GBP|€|EUR|rupees?|dollars?|pounds?|euros?|%|pages?|days?|weeks?|months?|users?|hours?|crores?|cr|lakhs?|lacs?|L|k|m))\b/giu

const HISTORICAL_CONTEXT_PATTERN = /\b(?:spent|paid|cost\s+us|previously|last\s+(?:year|month|quarter|project|time)|earlier\s+project|prior\s+year)\b/iu
const LINE_ITEM_CONTEXT_PATTERN = /\b(?:ticket|entry|pass|registration|hosting|domain|server|ssl|maintenance|seo|marketing|ads?|license|subscription|plugin|shipping|courier|per\s+(?:person|user|seat|ticket|item|page|month|year))\b/iu
const PROJECT_BUDGET_CONTEXT_PATTERN = /\b(?:project\s+)?(?:budget|overall\s+(?:budget|cost|spend)|total\s+(?:budget|cost|spend)|budget\s+cap)\b/iu

function unitMultiplier(unit: string | undefined): number {
  if (!unit) return 1
  const lower = unit.toLowerCase()
  if (lower === 'cr' || lower === 'crore' || lower === 'crores') return 10_000_000
  if (lower === 'l' || lower === 'lac' || lower === 'lacs' || lower === 'lakh' || lower === 'lakhs') return 100_000
  if (lower === 'm') return 1_000_000
  if (lower === 'k') return 1_000
  return 1
}

function parseNumeric(raw: string): number {
  return Number(raw.replaceAll(',', ''))
}

function normalizeCurrency(token: string | undefined): SupportedCurrency | undefined {
  if (!token) return undefined
  return CURRENCY_TOKEN_MAP[token.toLowerCase()] ?? CURRENCY_TOKEN_MAP[token]
}

function classifyScope(segmentText: string, relativeStart: number, relativeEnd: number): BudgetScope {
  const before = segmentText.slice(Math.max(0, relativeStart - 48), relativeStart)
  const after = segmentText.slice(relativeEnd, Math.min(segmentText.length, relativeEnd + 32))
  const windowText = `${before} ${after}`

  if (HISTORICAL_CONTEXT_PATTERN.test(before) || /\b(?:last\s+(?:year|month|quarter)|previously)\b/iu.test(after)) {
    return 'historical'
  }
  // Check specific line-item keywords before generic budget keyword so
  // "hosting cost is ₹20,000" or "add ₹2L for SEO" stays line-item.
  if (LINE_ITEM_CONTEXT_PATTERN.test(windowText) && !/\b(?:total|overall|project)\s+budget\b/iu.test(before)) {
    // Allow "website budget is ₹15L, hosting on Vercel" where hosting appears AFTER a comma/clause separator.
    const localBefore = before.slice(Math.max(before.lastIndexOf(','), before.lastIndexOf(';')) + 1)
    const localAfter = after.slice(0, after.search(/[,;.]|$/) === -1 ? after.length : after.search(/[,;.]/))
    if (LINE_ITEM_CONTEXT_PATTERN.test(`${localBefore} ${localAfter}`)) {
      return 'line-item'
    }
  }
  if (PROJECT_BUDGET_CONTEXT_PATTERN.test(before) || /^\s*budget\b/iu.test(after)) {
    return 'project-budget'
  }
  return 'unclear'
}

function determineValidity(hasNegativeSign: boolean, minAmount: number, maxAmount: number): BudgetValidity {
  if (hasNegativeSign || minAmount < 0 || maxAmount < 0) return 'invalid-negative'
  if (minAmount === 0 && maxAmount === 0) return 'invalid-zero'
  return 'valid'
}

function overlapsRange(ranges: readonly (readonly [number, number])[], start: number, end: number): boolean {
  return ranges.some(([rStart, rEnd]) => start < rEnd && rStart < end)
}

function isValidUnitForCurrency(unit: string | undefined, currency: SupportedCurrency, rawBeforeUnit: string): boolean {
  if (!unit) return true
  if (unit === 'l' || unit === 'L') {
    // Only treat single-letter L as lakhs for INR, never for USD/EUR/GBP.
    if (currency !== 'INR') return false
    // Reject if separated by space from lowercase 'l' (handled by regex uppercase requirement).
    return unit === 'L' && rawBeforeUnit.length > 0
  }
  return true
}

/**
 * Extracts budget/currency expressions using exact validated source spans.
 * Preserves semantic scope (project-budget vs line-item vs historical) and
 * rejects negative, zero, and separator-free adjacent numbers from confirming
 * a budget decision.
 */
export function extractBudgetExpressions(
  originalRequest: string,
  segments: readonly RequestSegment[],
  currencyHint?: SupportedCurrency,
): BudgetExpression[] {
  const expressions: BudgetExpression[] = []
  const coveredRanges: Array<readonly [number, number]> = []

  const pushExpression = (
    segment: RequestSegment,
    relativeStart: number,
    raw: string,
    currency: SupportedCurrency,
    currencySource: 'explicit' | 'context-hint',
    validity: BudgetValidity,
    minAmount: number,
    maxAmount: number,
  ): void => {
    const trimmed = raw.trimEnd()
    if (!trimmed || !Number.isFinite(minAmount) || !Number.isFinite(maxAmount)) return
    const start = segment.start + relativeStart
    const end = start + trimmed.length
    if (overlapsRange(coveredRanges, start, end)) return

    const evidence: Evidence = {
      quote: trimmed,
      start,
      end,
      sourceReference: segment.id,
    }
    if (!validateEvidence(evidence, originalRequest).valid) return

    const scope = classifyScope(segment.text, relativeStart, relativeStart + trimmed.length)
    coveredRanges.push([start, end])
    expressions.push({
      raw: trimmed,
      currency,
      currencySource,
      validity,
      scope,
      minAmount: Math.min(minAmount, maxAmount),
      maxAmount: Math.max(minAmount, maxAmount),
      evidence,
    })
  }

  for (const segment of segments) {
    // 1. Flag adjacent numbers before a currency without an explicit range separator ("100 200 USD").
    for (const match of segment.text.matchAll(ADJACENT_NUMBER_CURRENCY_PATTERN)) {
      const start = match.index
      const raw = match[0]
      if (start === undefined || !raw) continue
      const currency = normalizeCurrency(match[3])
      if (!currency) continue
      const first = parseNumeric(match[1] ?? '0')
      const second = parseNumeric(match[2] ?? '0')
      pushExpression(segment, start, raw, currency, 'explicit', 'ambiguous-range', first, second)
    }

    // 2. Prefix currency expressions ("₹15-20L", "INR 5 lakhs", "$10,000", "-₹5000", "₹0").
    for (const match of segment.text.matchAll(PREFIX_CURRENCY_PATTERN)) {
      const start = match.index
      const raw = match[0]
      if (start === undefined || !raw) continue
      const currency = normalizeCurrency(match[2])
      if (!currency) continue

      const neg1 = Boolean(match[1] || match[3])
      const unit1 = match[5]
      const rawAmount2 = match[6]
      const unit2 = match[7]

      // Drop invalid unit for non-INR currency (e.g., "$500 L") without fabricating a multiplier.
      const validUnit1 = isValidUnitForCurrency(unit1, currency, match[4] ?? '') ? unit1 : undefined
      const validUnit2 = isValidUnitForCurrency(unit2, currency, rawAmount2 ?? '') ? unit2 : undefined

      // If an invalid single-letter L followed a non-INR currency, keep only up to the numeric amount.
      let effectiveRaw = raw
      if (!rawAmount2 && unit1 && !validUnit1) {
        const unitIdx = raw.lastIndexOf(unit1)
        if (unitIdx > 0) effectiveRaw = raw.slice(0, unitIdx).trimEnd()
      }

      const effectiveUnit1 = validUnit1 ?? validUnit2
      const min = parseNumeric(match[4] ?? '0') * unitMultiplier(effectiveUnit1)
      const max = rawAmount2 ? parseNumeric(rawAmount2) * unitMultiplier(validUnit2 ?? validUnit1) : min
      const validity = determineValidity(neg1, min, max)
      pushExpression(segment, start, effectiveRaw, currency, 'explicit', validity, min, max)
    }

    // 3. Suffix currency expressions ("20L - 30L INR", "50k INR", "10-15 lakhs USD").
    for (const match of segment.text.matchAll(SUFFIX_CURRENCY_PATTERN)) {
      const start = match.index
      const raw = match[0]
      if (start === undefined || !raw) continue
      const currency = normalizeCurrency(match[6])
      if (!currency) continue

      const neg = Boolean(match[1])
      const unit1 = match[3]
      const rawAmount2 = match[4]
      const unit2 = match[5]

      const validUnit1 = isValidUnitForCurrency(unit1, currency, match[2] ?? '') ? unit1 : undefined
      const validUnit2 = isValidUnitForCurrency(unit2, currency, rawAmount2 ?? '') ? unit2 : undefined
      const effectiveUnit1 = validUnit1 ?? validUnit2
      const min = parseNumeric(match[2] ?? '0') * unitMultiplier(effectiveUnit1)
      const max = rawAmount2 ? parseNumeric(rawAmount2) * unitMultiplier(validUnit2 ?? validUnit1) : min
      const validity = determineValidity(neg, min, max)
      pushExpression(segment, start, raw, currency, 'explicit', validity, min, max)
    }

    // 4. Unambiguous Indian unit expressions ("15-20 L", "10-15 lakhs", "1.5 crores") near budget context.
    for (const match of segment.text.matchAll(INDIAN_UNIT_PATTERN)) {
      const start = match.index
      const raw = match[0]
      if (start === undefined || !raw) continue

      const isRange = Boolean(match[2] && match[4])
      const unitRaw = (isRange ? match[5] : match[8]) ?? ''
      // Reject lowercase standalone "l" in ordinary words.
      if (unitRaw === 'l') continue

      const neg = Boolean(isRange ? match[1] : match[6])
      const amount1Raw = (isRange ? match[2] : match[7]) ?? '0'
      const unit1Raw = isRange ? (match[3] === 'l' ? undefined : match[3]) : undefined
      const amount2Raw = isRange ? match[4] : undefined

      const min = parseNumeric(amount1Raw) * unitMultiplier(unit1Raw ?? unitRaw)
      const max = amount2Raw ? parseNumeric(amount2Raw) * unitMultiplier(unitRaw) : min

      const scope = classifyScope(segment.text, start, start + raw.length)
      if (scope === 'unclear' && !/\b(?:lakhs?|lacs?|crores?|cr)\b/iu.test(unitRaw)) continue

      const validity = determineValidity(neg, min, max)
      pushExpression(segment, start, raw, 'INR', 'explicit', validity, min, max)
    }

    // 5. Bare numeric budget amounts resolved only when currencyHint is provided.
    if (currencyHint) {
      for (const match of segment.text.matchAll(CONTEXT_BARE_BUDGET_PATTERN)) {
        const start = match.index
        const raw = match[0]
        if (start === undefined || !raw) continue
        const amount1 = match[2]
        if (!amount1) continue
        const neg = Boolean(match[1])
        const offsetInMatch = raw.indexOf(neg ? `${match[1]}${amount1}` : amount1)
        const quote = offsetInMatch >= 0 ? raw.slice(offsetInMatch) : raw
        const min = parseNumeric(amount1)
        const max = match[3] ? parseNumeric(match[3]) : min
        const validity = determineValidity(neg, min, max)
        pushExpression(segment, start + Math.max(0, offsetInMatch), quote, currencyHint, 'context-hint', validity, min, max)
      }
    }
  }

  return expressions.sort((left, right) => left.evidence.start - right.evidence.start)
}

export function formatBudgetAmount(amount: number, currency: SupportedCurrency): string {
  if (currency === 'INR') {
    if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(amount % 10_000_000 === 0 ? 0 : 2)} Cr`
    if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(amount % 100_000 === 0 ? 0 : 2)} L`
    return `₹${amount.toLocaleString('en-IN')}`
  }
  const symbols: Readonly<Record<Exclude<SupportedCurrency, 'INR'>, string>> = {
    USD: '$',
    GBP: '£',
    EUR: '€',
  }
  return `${symbols[currency]}${amount.toLocaleString('en-US')}`
}
