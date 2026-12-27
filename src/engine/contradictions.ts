import { extractBudgetExpressions, type BudgetExpression } from './budget.ts'
import { areNormalizedDatesEqual, normalizeDateExpression } from './dateNormalization.ts'
import { extractCandidates, type ExtractionCandidate } from './extractors.ts'
import { segmentRequest, type RequestSegment } from './segmenter.ts'
import { validateEvidence } from './evidenceValidator.ts'
import type { Evidence } from './types.ts'

export type ContradictionCategory = 'deadline' | 'quantity' | 'platform' | 'feature' | 'budget'

export interface ContradictionStatement {
  statement: string
  evidence: Evidence
  segmentId: string
}

export interface PotentialContradiction {
  id: string
  category: ContradictionCategory
  first: ContradictionStatement
  second: ContradictionStatement
  explanation: string
  humanReviewRequired: true
}

type PendingContradiction = Omit<PotentialContradiction, 'id'>

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  dozen: 12,
}

const EXCLUSIVE_WEB_PLATFORMS = new Set(['wordpress', 'shopify', 'webflow', 'wix', 'squarespace'])
const FEATURE_TERMS = ['contact form', 'authentication', 'search', 'payment integration', 'payments', 'notifications'] as const

/** Returns potential conflicts only; no pair is resolved or classified automatically. */
export function detectPotentialContradictions(
  originalRequest: string,
  precomputedSegments?: readonly RequestSegment[],
  precomputedCandidates?: readonly ExtractionCandidate[],
  precomputedBudgets?: readonly BudgetExpression[],
): PotentialContradiction[] {
  const segments = precomputedSegments ?? segmentRequest(originalRequest)
  const candidates = precomputedCandidates ?? extractCandidates(originalRequest, segments)
  const budgets = precomputedBudgets ?? extractBudgetExpressions(originalRequest, segments)
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]))
  const pending: PendingContradiction[] = []

  detectDeadlineConflicts(candidates, segmentById, originalRequest, pending)
  detectQuantityConflicts(candidates, segmentById, originalRequest, pending)
  detectPlatformConflicts(candidates, segmentById, originalRequest, pending)
  detectFeatureConflicts(segments, candidates, originalRequest, pending)
  detectBudgetConflicts(budgets, segmentById, originalRequest, pending)

  pending.sort((left, right) =>
    left.first.evidence.start - right.first.evidence.start ||
    left.second.evidence.start - right.second.evidence.start ||
    left.category.localeCompare(right.category),
  )

  const results: PotentialContradiction[] = []
  const seen = new Set<string>()
  for (const contradiction of pending) {
    const key = `${contradiction.category}\u0000${contradiction.first.evidence.start}\u0000${contradiction.second.evidence.start}`
    if (seen.has(key)) continue
    seen.add(key)
    results.push({ ...contradiction, id: `conflict-${results.length + 1}` })
  }
  return results
}

function detectDeadlineConflicts(
  candidates: readonly ExtractionCandidate[],
  segmentById: ReadonlyMap<string, RequestSegment>,
  originalRequest: string,
  output: PendingContradiction[],
): void {
  const deadlines = candidates.flatMap((candidate) => {
    if (candidate.category !== 'timeline') return []
    const normalizedDate = normalizeDateExpression(candidate.statement)
    if (!normalizedDate || normalizedDate.kind === 'ambiguous-slash') return []
    const segment = segmentById.get(candidate.segmentId)
    const event = segment ? deadlineEvent(segment.text) : undefined
    const operator = deadlineOperator(candidate.statement) ?? (event ? 'specified-date' : undefined)
    return segment && event && operator
      ? [{ candidate, segment, event, operator, normalizedDate }]
      : []
  })

  for (let firstIndex = 0; firstIndex < deadlines.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < deadlines.length; secondIndex += 1) {
      const first = deadlines[firstIndex]
      const second = deadlines[secondIndex]
      if (!first || !second || first.segment.id === second.segment.id) continue
      if (first.event !== second.event) continue
      const equal = areNormalizedDatesEqual(first.normalizedDate, second.normalizedDate)
      if (equal !== false) continue
      const operatorNote = first.operator === second.operator
        ? `using “${first.operator}”`
        : `(“${first.operator}” vs “${second.operator}”)`
      const pair = makePair(
        'deadline',
        first.segment,
        second.segment,
        originalRequest,
        `Both statements set a ${first.event.replaceAll('-', ' ')} ${operatorNote}, but normalize to different dates (${first.normalizedDate.isoKey} vs ${second.normalizedDate.isoKey}). Their relationship needs human review.`,
      )
      if (pair) output.push(pair)
    }
  }
}

function detectBudgetConflicts(
  budgets: readonly BudgetExpression[],
  segmentById: ReadonlyMap<string, RequestSegment>,
  originalRequest: string,
  output: PendingContradiction[],
): void {
  // Compare ONLY valid project-level budgets — never line-item costs or historical spend.
  const projectBudgets = budgets.flatMap((budget) => {
    if (budget.validity !== 'valid' || budget.scope !== 'project-budget') return []
    const segment = segmentById.get(budget.evidence.sourceReference)
    return segment ? [{ budget, segment }] : []
  })

  for (let firstIndex = 0; firstIndex < projectBudgets.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < projectBudgets.length; secondIndex += 1) {
      const first = projectBudgets[firstIndex]
      const second = projectBudgets[secondIndex]
      if (!first || !second || first.segment.id === second.segment.id) continue
      if (first.budget.currency !== second.budget.currency) {
        const pair = makePair(
          'budget',
          first.segment,
          second.segment,
          originalRequest,
          `Two project budget statements use different currencies (${first.budget.currency} “${first.budget.raw}” vs ${second.budget.currency} “${second.budget.raw}”). Direct comparison is not possible without a confirmed exchange rate; human review is required.`,
        )
        if (pair) output.push(pair)
        continue
      }
      // Non-overlapping numeric ranges indicate a potential budget contradiction.
      const rangesOverlap =
        first.budget.minAmount <= second.budget.maxAmount &&
        second.budget.minAmount <= first.budget.maxAmount
      if (rangesOverlap) continue
      const pair = makePair(
        'budget',
        first.segment,
        second.segment,
        originalRequest,
        `Two statements specify non-overlapping ${first.budget.currency} project budgets (“${first.budget.raw}” vs “${second.budget.raw}”). Human review is required to confirm which budget applies.`,
      )
      if (pair) output.push(pair)
    }
  }
}

function detectQuantityConflicts(
  candidates: readonly ExtractionCandidate[],
  segmentById: ReadonlyMap<string, RequestSegment>,
  originalRequest: string,
  output: PendingContradiction[],
): void {
  const quantities = candidates.flatMap((candidate) => {
    if (candidate.category !== 'quantity') return []
    const segment = segmentById.get(candidate.segmentId)
    const parsed = parseQuantity(candidate.statement)
    const scope = segment ? projectScope(segment.text) : undefined
    return segment && parsed && scope ? [{ candidate, segment, ...parsed, scope }] : []
  })

  for (let firstIndex = 0; firstIndex < quantities.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < quantities.length; secondIndex += 1) {
      const first = quantities[firstIndex]
      const second = quantities[secondIndex]
      if (!first || !second || first.segment.id === second.segment.id) continue
      if (first.scope !== second.scope || first.unit !== second.unit || first.amount === second.amount) continue
      const pair = makePair(
        'quantity',
        first.segment,
        second.segment,
        originalRequest,
        `Both statements give different ${first.unit} counts for the same explicitly named ${first.scope.replaceAll('-', ' ')}. Human review is required to determine whether they conflict.`,
      )
      if (pair) output.push(pair)
    }
  }
}

function detectPlatformConflicts(
  candidates: readonly ExtractionCandidate[],
  segmentById: ReadonlyMap<string, RequestSegment>,
  originalRequest: string,
  output: PendingContradiction[],
): void {
  const platforms = candidates.flatMap((candidate) => {
    if (candidate.category !== 'platform') return []
    const segment = segmentById.get(candidate.segmentId)
    const platform = candidate.statement.toLowerCase()
    const scope = segment ? projectScope(segment.text) : undefined
    const constrained = segment && /\b(?:must|should|needs? to|is required to|only|built on|platform is)\b/iu.test(segment.text)
    return segment && scope && constrained && EXCLUSIVE_WEB_PLATFORMS.has(platform)
      ? [{ candidate, segment, platform, scope }]
      : []
  })

  for (let firstIndex = 0; firstIndex < platforms.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < platforms.length; secondIndex += 1) {
      const first = platforms[firstIndex]
      const second = platforms[secondIndex]
      if (!first || !second || first.segment.id === second.segment.id) continue
      if (first.scope !== second.scope || first.platform === second.platform) continue
      const pair = makePair(
        'platform',
        first.segment,
        second.segment,
        originalRequest,
        `The same explicitly named ${first.scope.replaceAll('-', ' ')} is constrained to two different website platforms. They may be integrable or refer to separate parts, so human review is required.`,
      )
      if (pair) output.push(pair)
    }
  }
}

function detectFeatureConflicts(
  segments: readonly RequestSegment[],
  candidates: readonly ExtractionCandidate[],
  originalRequest: string,
  output: PendingContradiction[],
): void {
  const positive = candidates.flatMap((candidate) => {
    if (candidate.category !== 'feature') return []
    const segment = segments.find((item) => item.id === candidate.segmentId)
    if (!segment || !hasPositiveFeatureWording(segment.text, candidate.statement)) return []
    const scope = projectScope(segment.text)
    return scope ? [{ segment, feature: normalizeFeature(candidate.statement), scope }] : []
  })

  const negative = segments.flatMap((segment) => {
    const matches: Array<{ segment: typeof segment; feature: string; scope: string }> = []
    for (const feature of FEATURE_TERMS) {
      const pattern = new RegExp(
        `\\b(?:must|should|will|do|does)\\s+not\\s+(?:include|have|support|provide|offer|allow)?\\s*(?:a|an|the)?\\s*${escapeRegExp(feature)}s?\\b`,
        'iu',
      )
      if (pattern.test(segment.text)) {
        const scope = projectScope(segment.text)
        if (scope) matches.push({ segment, feature: normalizeFeature(feature), scope })
      }
    }
    return matches
  })

  for (const affirmative of positive) {
    for (const negativeStatement of negative) {
      if (affirmative.segment.id === negativeStatement.segment.id) continue
      if (affirmative.feature !== negativeStatement.feature || affirmative.scope !== negativeStatement.scope) continue
      const pair = makePair(
        'feature',
        affirmative.segment,
        negativeStatement.segment,
        originalRequest,
        `One statement explicitly requires ${affirmative.feature} while the other explicitly forbids it for the same named ${affirmative.scope.replaceAll('-', ' ')}. Human review is required.`,
      )
      if (pair) output.push(pair)
    }
  }
}

function makePair(
  category: ContradictionCategory,
  firstSegment: ReturnType<typeof segmentRequest>[number],
  secondSegment: ReturnType<typeof segmentRequest>[number],
  originalRequest: string,
  explanation: string,
): PendingContradiction | undefined {
  const first = statementFromSegment(firstSegment, originalRequest)
  const second = statementFromSegment(secondSegment, originalRequest)
  if (!first || !second) return undefined
  return { category, first, second, explanation, humanReviewRequired: true }
}

function statementFromSegment(
  segment: ReturnType<typeof segmentRequest>[number],
  originalRequest: string,
): ContradictionStatement | undefined {
  const evidence: Evidence = {
    quote: segment.text,
    start: segment.start,
    end: segment.end,
    sourceReference: segment.id,
  }
  if (!validateEvidence(evidence, originalRequest).valid) return undefined
  return { statement: segment.text, evidence, segmentId: segment.id }
}

function deadlineEvent(statement: string): string | undefined {
  if (/\b(?:deadline|due date)\b/iu.test(statement)) return 'project-deadline'
  if (/\bfinal delivery\b/iu.test(statement)) return 'final-delivery'
  if (/\b(?:project completion|completion date|finish date)\b/iu.test(statement)) return 'project-completion'
  if (/\b(?:go[- ]live|launch)\b/iu.test(statement)) return 'launch'
  if (/\bdelivery date\b/iu.test(statement)) return 'delivery-date'
  return undefined
}

function deadlineOperator(statement: string): string | undefined {
  return statement.match(/^(due by|no later than|before|by|on)\b/iu)?.[1]?.toLowerCase()
}

function parseQuantity(statement: string): { amount: number; unit: string } | undefined {
  const match = statement.match(/^(\d+(?:\.\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen)\s+(.+)$/iu)
  const quantity = match?.[1]?.toLowerCase()
  const rawUnit = match?.[2]?.toLowerCase()
  if (!quantity || !rawUnit) return undefined
  const amount = Number.isNaN(Number(quantity)) ? NUMBER_WORDS[quantity] : Number(quantity)
  if (amount === undefined) return undefined
  return { amount, unit: rawUnit.endsWith('s') ? rawUnit.slice(0, -1) : rawUnit }
}

function projectScope(statement: string): string | undefined {
  const scopes: ReadonlyArray<readonly [string, RegExp]> = [
    ['landing-page', /\blanding page\b/iu],
    ['mobile-app', /\bmobile app(?:lication)?\b/iu],
    ['website', /\b(?:website|web site|site)\b/iu],
    ['app', /\bapp(?:lication)?\b/iu],
    ['dashboard', /\bdashboard\b/iu],
    ['report', /\breport\b/iu],
    ['online-store', /\b(?:online store|store)\b/iu],
    ['portal', /\bportal\b/iu],
  ]
  const found = scopes.filter(([, pattern]) => pattern.test(statement)).map(([scope]) => scope)
  const uniqueScopes = [...new Set(found)]
  return uniqueScopes.length === 1 ? uniqueScopes[0] : undefined
}

function hasPositiveFeatureWording(statement: string, feature: string): boolean {
  const featureIndex = statement.toLowerCase().indexOf(feature.toLowerCase())
  if (featureIndex < 0) return false
  return /\b(?:must|should|will|need|require|include|add|provide|support|offer|have)\b/iu.test(
    statement.slice(0, featureIndex),
  )
}

function normalizeFeature(feature: string): string {
  const normalized = feature.toLowerCase()
  const aliases: Readonly<Record<string, string>> = {
    'contact forms': 'contact form',
    payments: 'payment',
    'payment integration': 'payment',
    'payment integrations': 'payment',
    notifications: 'notification',
  }
  return aliases[normalized] ?? normalized
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}
