import type { Evidence } from '../engine/types.ts'

export interface SourceTextPart {
  text: string
  highlighted: boolean
  evidenceIds: string[]
}

/** Splits the untouched source at exact UTF-16 evidence boundaries. Invalid spans are ignored. */
export function buildSourceTextParts(originalRequest: string, evidenceItems: readonly Evidence[]): SourceTextPart[] {
  const validEvidence = [...new Map(
    evidenceItems
      .filter((evidence) =>
        Number.isInteger(evidence.start) &&
        Number.isInteger(evidence.end) &&
        evidence.start >= 0 &&
        evidence.end > evidence.start &&
        evidence.end <= originalRequest.length &&
        originalRequest.slice(evidence.start, evidence.end) === evidence.quote,
      )
      .map((evidence) => [`${evidence.start}-${evidence.end}`, evidence] as const),
  ).values()]

  const boundaries = new Set<number>([0, originalRequest.length])
  for (const evidence of validEvidence) {
    boundaries.add(evidence.start)
    boundaries.add(evidence.end)
  }
  const orderedBoundaries = [...boundaries].sort((left, right) => left - right)

  return orderedBoundaries.slice(0, -1).flatMap((start, index) => {
    const end = orderedBoundaries[index + 1]
    if (end === undefined || start === end) return []
    const coveringEvidence = validEvidence.filter((item) => item.start <= start && item.end >= end)
    return [{
      text: originalRequest.slice(start, end),
      highlighted: coveringEvidence.length > 0,
      evidenceIds: validEvidence
        .filter((item) => item.start === start)
        .map((item) => evidenceAnchorId(item)),
    }]
  })
}

export function evidenceAnchorId(evidence: Pick<Evidence, 'start' | 'end'>): string {
  return `source-evidence-${evidence.start}-${evidence.end}`
}
