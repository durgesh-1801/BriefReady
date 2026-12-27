import { validateEvidence } from './evidenceValidator.ts'
import { segmentRequest, type RequestSegment } from './segmenter.ts'
import type { Evidence } from './types.ts'

export type ExtractionCategory =
  | 'deliverable'
  | 'feature'
  | 'quantity'
  | 'timeline'
  | 'platform'
  | 'responsibility'

export interface ExtractionCandidate {
  id: string
  category: ExtractionCategory
  statement: string
  evidence: Evidence
  segmentId: string
}

interface MatchRule {
  category: Exclude<ExtractionCategory, 'responsibility'>
  pattern: RegExp
}

const MATCH_RULES: readonly MatchRule[] = [
  {
    category: 'deliverable',
    pattern: /\b(?:landing pages?|websites?|web apps?|mobile apps?|mobile applications?|applications?|dashboards?|reports?|APIs?|e-?commerce sites?|e-?commerce platforms?|online stores?|portals?|brochures?|logos?|presentations?|design systems?)\b/giu,
  },
  {
    category: 'feature',
    pattern: /\b(?:contact forms?|registration forms?|user authentication|authentication|login(?:\/sign[- ]?up)?|search(?: functionality| bar)?|payment integrations?|payments?|Razorpay|UPI|notifications?|shopping carts?|file uploads?|booking systems?|analytics|filtering|filters?|maps?|live chat|subscriptions?|checkout|reviews?)\b/giu,
  },
  {
    category: 'quantity',
    pattern: /\b(?:\d+(?:\.\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen)\s+(?:pages?|screens?|users?|products?|revisions?|forms?|languages?|sections?|emails?|locations?|integrations?|filters?|team members?)\b/giu,
  },
  {
    category: 'timeline',
    pattern: /\b(?:(?:due by|by|before|on)\s+)?(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)(?:,?\s+\d{4})?)|\b(?:no later than|due by|in|within|over|after|before|by|on)\s+(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:(?:business|working)\s+)?(?:days?|weeks?|months?|years?|hours?)|(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:(?:business|working)\s+)?(?:days?|weeks?|months?|years?|hours?)|\b(?:(?:due by|by|before|on)\s+)?(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\bQ[1-4]\s+\d{4}\b/giu,
  },
  {
    category: 'platform',
    pattern: /\b(?:React Native|Next\.js|Tailwind CSS|Amazon Web Services|Google Cloud|TypeScript|JavaScript|WordPress|Webflow|Squarespace|Cloudflare|PostgreSQL|MongoDB|Supabase|Firebase|Salesforce|HubSpot|Shopify|Kubernetes|Angular|Netlify|Svelte|Vercel|Docker|Python|Django|Windows|Android|macOS|Laravel|GitHub|GitLab|iOS|React|Vite|Tailwind|AWS|Azure|Stripe|Figma|Framer|MySQL|Vue)\b/gu,
  },
]

const RESPONSIBILITY_START = /\b(?:the\s+)?(?:client|customer|developer|designer|agency)\s+(?:is\s+responsible\s+for|are\s+responsible\s+for|will|must|should|shall|needs?\s+to|provides?|supply|supplies)\b|\b(?:our\s+team|we)\s+(?:will|must|should|shall|needs?\s+to|provide|provides|supply|supplies)\b|\bi(?:'ll|’ll|\s+will)\s+(?:send|provide|supply|deliver|write|create|approve)\b/giu
const NEGATED_CONTEXT = /(?:\bno\b|\bwithout\b|\bnever\b|\bnot\b|\bdo not\b|\bdoes not\b|\bdon't\b|\bdoesn't\b)[^.!?;:]{0,48}$/iu

/**
 * Finds explicit project terms in a request. Candidates remain unclassified;
 * each statement is a verbatim source span with offsets validated against the
 * original request before it is returned.
 */
export function extractCandidates(
  originalRequest: string,
  precomputedSegments?: readonly RequestSegment[],
): ExtractionCandidate[] {
  const segments = precomputedSegments ?? segmentRequest(originalRequest)
  const pending: Array<Omit<ExtractionCandidate, 'id'>> = []

  for (const segment of segments) {
    const quantityRule = MATCH_RULES.find((rule) => rule.category === 'quantity')
    const quantityRanges: Array<readonly [number, number]> = []
    if (quantityRule) {
      for (const match of segment.text.matchAll(quantityRule.pattern)) {
        quantityRanges.push([match.index, match.index + match[0].length])
      }
    }

    for (const rule of MATCH_RULES) {
      for (const match of segment.text.matchAll(rule.pattern)) {
        const relativeStart = match.index
        const statement = match[0]
        if (
          relativeStart === undefined ||
          (rule.category === 'feature' && isCoveredByQuantity(relativeStart, statement.length, quantityRanges)) ||
          isNegated(segment.text, relativeStart, statement.length)
        ) {
          continue
        }
        const candidate = createCandidate(
          rule.category,
          statement,
          segment.start + relativeStart,
          segment.id,
          originalRequest,
        )
        if (candidate) pending.push(candidate)
      }
    }

    const responsibilities = [...segment.text.matchAll(RESPONSIBILITY_START)]
    for (let index = 0; index < responsibilities.length; index += 1) {
      const match = responsibilities[index]
      const relativeStart = match?.index
      if (relativeStart === undefined) continue

      const nextStart = responsibilities[index + 1]?.index
      const relativeEnd = nextStart ?? segment.text.trimEnd().length
      const statement = segment.text.slice(relativeStart, relativeEnd).trimEnd()
      if (statement.length === 0 || isNegated(segment.text, relativeStart, statement.length)) continue

      const candidate = createCandidate(
        'responsibility',
        statement,
        segment.start + relativeStart,
        segment.id,
        originalRequest,
      )
      if (candidate) pending.push(candidate)
    }
  }

  pending.sort((left, right) => {
    const offsetDifference = left.evidence.start - right.evidence.start
    if (offsetDifference !== 0) return offsetDifference
    return left.category.localeCompare(right.category)
  })

  const candidates: ExtractionCandidate[] = []
  const seen = new Set<string>()
  for (const candidate of pending) {
    const key = `${candidate.category}\u0000${candidate.statement.toLocaleLowerCase('en-US')}`
    if (seen.has(key)) continue
    seen.add(key)
    candidates.push({ ...candidate, id: `candidate-${candidates.length + 1}` })
  }

  return candidates
}

function isCoveredByQuantity(
  start: number,
  length: number,
  quantityRanges: readonly (readonly [number, number])[],
): boolean {
  const end = start + length
  return quantityRanges.some(([quantityStart, quantityEnd]) => start >= quantityStart && end <= quantityEnd)
}

function createCandidate(
  category: ExtractionCategory,
  statement: string,
  start: number,
  segmentId: string,
  originalRequest: string,
): Omit<ExtractionCandidate, 'id'> | undefined {
  const evidence: Evidence = {
    quote: statement,
    start,
    end: start + statement.length,
    sourceReference: segmentId,
  }
  if (!validateEvidence(evidence, originalRequest).valid) return undefined

  return { category, statement, evidence, segmentId }
}

function isNegated(text: string, start: number, length: number): boolean {
  const before = text.slice(Math.max(0, start - 48), start)
  const candidate = text.slice(start, start + length)
  const directNegation = /(?:\bno\b|\bwithout\b|\bnever\b|\bnot\b|\bdo not\b|\bdoes not\b|\bdon't\b|\bdoesn't\b)(?:\s+(?:need|require|include|want|have|build|add))?\s+(?:(?:a|an|the)\s+)?$/iu
  return directNegation.test(before) || NEGATED_CONTEXT.test(candidate)
}
