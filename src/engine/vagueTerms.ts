import { validateEvidence } from './evidenceValidator.ts'
import { segmentRequest, type RequestSegment } from './segmenter.ts'
import type { Evidence } from './types.ts'

export type VagueTermCategory =
  | 'subjective-style'
  | 'relative-quantity'
  | 'relative-time'
  | 'quality-expectation'
  | 'ambiguous-reference'
  | 'open-commitment'

const VAGUE_TERM_CATEGORIES: readonly VagueTermCategory[] = [
  'subjective-style',
  'relative-quantity',
  'relative-time',
  'quality-expectation',
  'ambiguous-reference',
  'open-commitment',
]

export interface VagueTermDetection {
  id: string
  phrase: string
  start: number
  end: number
  category: VagueTermCategory
  reason: string
  segmentId: string
  evidence: Evidence
  validation: { valid: true; evidence: Evidence }
}

interface VagueTermLexiconEntry {
  pattern: RegExp
  reason: string
}

/** Categorized phrase patterns and explanations; matching stays deterministic. */
export const VAGUE_TERM_LEXICONS: Readonly<Record<VagueTermCategory, readonly VagueTermLexiconEntry[]>> = {
  'subjective-style': [{
    pattern: /\b(?:modern|clean|simple|professional|attractive|beautiful|old)\b|\bbrand pop\b/giu,
    reason: 'The phrase describes style or appearance without a measurable reference.',
  }],
  'relative-quantity': [{
    pattern: /\b(?:a few|several|some|many)\s+(?:[\p{L}-]+\s+)?(?:pages?|screens?|users?|products?|revisions?|images?|sections?|features?|options?|items?|days?|weeks?)\b|\b(?:small|large|big)\s+(?:number of\s+)?(?:pages?|screens?|users?|products?|revisions?|images?|sections?|features?|options?|items?|websites?|sites?|apps?|applications?|dashboards?|reports?|budgets?)\b/giu,
    reason: 'The quantity or size is relative and does not specify a checkable amount or threshold.',
  }],
  'relative-time': [{
    pattern: /\b(?:ASAP|as soon as possible|as quickly as possible|very soon|soon|quickly|urgently|tight deadline|end of (?:the )?(?:month|week|quarter|year)|next (?:week|month|quarter)|before Diwali)\b/giu,
    reason: 'The timing does not state a specific date, duration, or measurable response target.',
  }],
  'quality-expectation': [{
    pattern: /\b(?:user[- ]friendly|high quality|fast|slow|secure|scalable)\b/giu,
    reason: 'The quality expectation lacks a stated measure or acceptance criterion.',
  }],
  'ambiguous-reference': [
    {
      pattern: /\b(?:similar to|inspired by|like)\s+(?:the\s+)?[\p{Lu}][\p{L}\p{N}&'’/-]*(?:\s+[\p{Lu}][\p{L}\p{N}&'’/-]*){0,3}/gu,
      reason: 'The reference does not specify which qualities or elements should be followed.',
    },
    {
      pattern: /\b(?:inspired by)\s+(?:a|the)\s+reference\b/giu,
      reason: 'The referenced material is not identified.',
    },
  ],
  'open-commitment': [{
    pattern: /\b(?:flexible budget|budget\s+is\s+flexible|as needed|whatever works|unlimited revisions)\b/giu,
    reason: 'The commitment leaves its amount, limit, or decision rule open.',
  }],
}

const PRODUCT_CONTEXT = '(?:website|site|app|application|dashboard|page|platform|api|system|product|service|load|response|performance|interface|search|checkout|login|account|infrastructure|design|layout|brand|style|appearance|visuals?|content)'

/** Finds context-supported vague phrases without assigning requirement classes. */
export function detectVagueTerms(
  originalRequest: string,
  precomputedSegments?: readonly RequestSegment[],
): VagueTermDetection[] {
  const detections: VagueTermDetection[] = []

  for (const segment of precomputedSegments ?? segmentRequest(originalRequest)) {
    const segmentContext = segment.text
    for (const category of VAGUE_TERM_CATEGORIES) {
      for (const entry of VAGUE_TERM_LEXICONS[category]) {
        for (const match of segmentContext.matchAll(entry.pattern)) {
          const relativeStart = match.index
          const phrase = match[0]
          if (relativeStart === undefined || !hasRelevantContext(category, segmentContext, relativeStart, phrase.length)) {
            continue
          }

          const start = segment.start + relativeStart
          const end = start + phrase.length
          const evidence: Evidence = {
            quote: phrase,
            start,
            end,
            sourceReference: segment.id,
          }
          const validation = validateEvidence(evidence, originalRequest)
          if (!validation.valid) continue

          detections.push({
            id: '',
            phrase,
            start,
            end,
            category,
            reason: entry.reason,
            segmentId: segment.id,
            evidence,
            validation,
          })
        }
      }
    }
  }

  detections.sort((left, right) => left.start - right.start || left.end - right.end)
  const uniqueDetections: VagueTermDetection[] = []
  const seen = new Set<string>()
  for (const detection of detections) {
    const key = `${detection.category}\u0000${detection.start}\u0000${detection.end}`
    if (seen.has(key)) continue
    seen.add(key)
    uniqueDetections.push({ ...detection, id: `vague-${uniqueDetections.length + 1}` })
  }

  return uniqueDetections
}

function hasRelevantContext(
  category: VagueTermCategory,
  segment: string,
  start: number,
  length: number,
): boolean {
  if (category === 'ambiguous-reference' || category === 'open-commitment') return true
  if (category === 'relative-quantity') return true

  const before = segment.slice(Math.max(0, start - 80), start)
  const after = segment.slice(start + length, Math.min(segment.length, start + length + 36))

  if (category === 'subjective-style') {
    const term = segment.slice(start, start + length)
    if (term.toLowerCase() === 'clean' && /[-\p{L}]/u.test(segment[start + length] ?? '')) return false
    if (term.toLowerCase() === 'clean' && /^\s+up\b/iu.test(segment.slice(start + length))) return false
    const targetFollows = new RegExp(`^\\s+${PRODUCT_CONTEXT}\\b`, 'iu').test(after)
    const productPredicate = new RegExp(
      `\\b${PRODUCT_CONTEXT}\\b[^.!?;:]{0,32}\\b(?:is|are|be|looks?|feels?|seems?|appears?|remain|stay|become|should|must)\\b[^.!?;:]{0,36}$`,
      'iu',
    )
    const makeTarget = new RegExp(
      `\\b(?:make|keep|want|need|prefer)\\b[^.!?;:]{0,40}\\b${PRODUCT_CONTEXT}\\b[^.!?;:]*$`,
      'iu',
    )
    const lastSeparator = Math.max(segment.lastIndexOf(','), segment.lastIndexOf(';'), segment.lastIndexOf(':'))
    const modifierList = lastSeparator < 0 ? '' : segment.slice(lastSeparator + 1).trim().replace(/[.!?]+$/u, '')
    const hasProductBeforeList = lastSeparator >= 0 && new RegExp(`\\b${PRODUCT_CONTEXT}\\b`, 'iu').test(segment.slice(0, lastSeparator))
    const isDesignModifierList = /^(?:(?:and\s+)?(?:modern|clean|simple|professional|attractive|beautiful|old))(?:\s+and\s+(?:modern|clean|simple|professional|attractive|beautiful|old))*$/iu.test(modifierList)
    return targetFollows || productPredicate.test(before) || makeTarget.test(before) || (hasProductBeforeList && isDesignModifierList)
  }

  if (category === 'quality-expectation') {
    const term = segment.slice(start, start + length).toLowerCase()
    const followingText = after
    if (term === 'fast' && /^[- ](?:food|company)\b/iu.test(followingText)) return false
    const targetFollows = new RegExp(`^\\s+${PRODUCT_CONTEXT}\\b`, 'iu').test(after)
    const productPredicate = new RegExp(
      `\\b${PRODUCT_CONTEXT}\\b[^.!?;:]{0,32}\\b(?:is|are|be|seem|look|feel|remain|stay|become|should|must|can|run|load|respond)\\b[^.!?;:]{0,48}$`,
      'iu',
    )
    const possessivePredicate = term === 'slow' &&
      new RegExp(`\\b${PRODUCT_CONTEXT}\\b[^.!?;:]{0,32}\\bit(?:'s| is)\\s*$`, 'iu').test(before)
    return targetFollows || productPredicate.test(before) || possessivePredicate
  }

  const timeAction = /\b(?:launch|deliver|delivery|deadline|finish|complete|completion|build|respond|response|turnaround|work|project|review|ship|event|live)\b[^.!?;:]{0,40}$/iu
  return timeAction.test(before)
}
