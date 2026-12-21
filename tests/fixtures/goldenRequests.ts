import { SAMPLE_REQUESTS } from '../../src/data/sampleRequests.ts'

export const GOLDEN_AUDIT_STATES = ['Clear', 'Vague', 'Absent', 'N/A'] as const
export type GoldenAuditState = (typeof GOLDEN_AUDIT_STATES)[number]

export const GOLDEN_CATEGORIES = [
  'Scope',
  'Features',
  'Content',
  'Date',
  'Budget',
  'Platform',
  'Style',
  'Done',
] as const
export type GoldenCategory = (typeof GOLDEN_CATEGORIES)[number]

export interface GoldenRequest {
  id: `R${number}`
  /** Verbatim request preserved from the original Round 1 source audit. */
  request: string
  audit: Readonly<Record<GoldenCategory, GoldenAuditState>>
  /** Verbatim source anchors for every category the original audit marked present. */
  evidenceQuotes: Readonly<Partial<Record<GoldenCategory, string>>>
}

function originalRequest(id: GoldenRequest['id']): string {
  const sample = SAMPLE_REQUESTS.find((item) => item.id === id)
  if (!sample) throw new Error(`Golden request source missing: ${id}`)
  return sample.request
}

/** Original request strings and source audit labels. Do not edit to tune engine output. */
export const GOLDEN_REQUESTS: readonly GoldenRequest[] = [
  {
    id: 'R1',
    request: originalRequest('R1'),
    audit: {
      Scope: 'Vague', Features: 'Absent', Content: 'Absent', Date: 'Vague',
      Budget: 'Absent', Platform: 'Absent', Style: 'Vague', Done: 'Absent',
    },
    evidenceQuotes: { Scope: 'website', Date: 'quickly', Style: 'modern' },
  },
  {
    id: 'R2',
    request: originalRequest('R2'),
    audit: {
      Scope: 'Clear', Features: 'Absent', Content: 'Clear', Date: 'Clear',
      Budget: 'Absent', Platform: 'Clear', Style: 'Absent', Done: 'Absent',
    },
    evidenceQuotes: {
      Scope: '5-page portfolio site', Content: "I'll send the photos.",
      Date: 'by 30 Jan', Platform: 'WordPress',
    },
  },
  {
    id: 'R3',
    request: originalRequest('R3'),
    audit: {
      Scope: 'Vague', Features: 'Vague', Content: 'Absent', Date: 'Absent',
      Budget: 'Absent', Platform: 'Absent', Style: 'Vague', Done: 'Absent',
    },
    evidenceQuotes: { Scope: 'an app', Features: 'like Zomato', Style: 'simple' },
  },
  {
    id: 'R4',
    request: originalRequest('R4'),
    audit: {
      Scope: 'Clear', Features: 'N/A', Content: 'Absent', Date: 'Absent',
      Budget: 'Vague', Platform: 'N/A', Style: 'Vague', Done: 'Absent',
    },
    evidenceQuotes: { Scope: 'our logo', Budget: 'Budget is flexible', Style: 'brand pop' },
  },
  {
    id: 'R5',
    request: originalRequest('R5'),
    audit: {
      Scope: 'Clear', Features: 'Vague', Content: 'Absent', Date: 'Vague',
      Budget: 'Absent', Platform: 'Absent', Style: 'Absent', Done: 'Absent',
    },
    evidenceQuotes: { Scope: 'online store for our candles', Features: 'payments via Razorpay', Date: 'live before Diwali' },
  },
  {
    id: 'R6',
    request: originalRequest('R6'),
    audit: {
      Scope: 'Vague', Features: 'Absent', Content: 'N/A', Date: 'Absent',
      Budget: 'Absent', Platform: 'Absent', Style: 'Vague', Done: 'Vague',
    },
    evidenceQuotes: { Scope: 'my website', Style: 'slow and looks old', Done: 'Fix my website' },
  },
  {
    id: 'R7',
    request: originalRequest('R7'),
    audit: {
      Scope: 'Clear', Features: 'Clear', Content: 'Absent', Date: 'Vague',
      Budget: 'Absent', Platform: 'Absent', Style: 'Absent', Done: 'Absent',
    },
    evidenceQuotes: { Scope: 'Landing page for our event', Features: 'registration form', Date: 'ASAP' },
  },
  {
    id: 'R8',
    request: originalRequest('R8'),
    audit: {
      Scope: 'Vague', Features: 'Absent', Content: 'Vague', Date: 'Absent',
      Budget: 'Absent', Platform: 'Absent', Style: 'Vague', Done: 'Absent',
    },
    evidenceQuotes: { Scope: 'dashboard', Content: 'sales data', Style: 'simple and clean' },
  },
] as const

/** Resolve exact source spans at runtime so evidence offsets are never hand-entered. */
export function resolveGoldenEvidence(request: string, quote: string): { quote: string; start: number; end: number } {
  const start = request.indexOf(quote)
  if (start < 0) throw new Error(`Golden evidence quote not found in its request: ${quote}`)
  return { quote, start, end: start + quote.length }
}

