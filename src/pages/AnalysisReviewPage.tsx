import { useState } from 'react'
import type { AnalysisResult, Classification, ClientClarification, EvidencedRequirement, Evidence, Requirement } from '../engine/types.ts'
import { validateEvidence } from '../engine/evidenceValidator.ts'
import { PlaceholderPanel } from '../components/PlaceholderPanel.tsx'
import { Button } from '../components/Button.tsx'
import { formatReadableTimestamp } from '../utils/formatTimestamp.ts'
import { buildSourceTextParts, evidenceAnchorId } from '../utils/sourceHighlights.ts'

interface AnalysisReviewPageProps {
  result: AnalysisResult | null
  analysisStale?: boolean
  clarifications?: readonly ClientClarification[]
  onNavigateToBrief?: () => void
  onReanalyze?: () => void
}

type ReviewFilter = 'all' | Classification

const REQUIREMENT_GROUPS: readonly {
  status: Classification
  label: string
  description: string
  requirements: (result: AnalysisResult) => readonly Requirement[]
}[] = [
  {
    status: 'confirmed',
    label: 'Confirmed requirements',
    description: 'Specific requirements supported by exact source evidence.',
    requirements: (result) => result.confirmedRequirements,
  },
  {
    status: 'unclear',
    label: 'Unclear requirements',
    description: 'Requirements that need clarification because their wording is vague or conflicting.',
    requirements: (result) => result.unclearRequirements,
  },
  {
    status: 'missing',
    label: 'Missing decisions',
    description: 'Relevant decisions that were not mentioned in the original request.',
    requirements: (result) => result.missingDecisions,
  },
]

const STATUS_DOT: Record<Classification, string> = {
  confirmed: 'bg-[#4E8A6E]',
  unclear: 'bg-[#D49A4A]',
  missing: 'bg-[#C26458]',
}

function evidenceKey(evidence: Evidence): string {
  return `${evidence.start}:${evidence.end}:${evidence.sourceReference}`
}

function computeLineNumber(text: string, offset: number): number {
  const safeOffset = Math.max(0, Math.min(offset, text.length))
  let line = 1
  for (let i = 0; i < safeOffset; i += 1) {
    if (text[i] === '\n') line += 1
  }
  return line
}

function formatLineNumber(line: number): string {
  return String(line).padStart(2, '0')
}

interface IndexedSpan {
  key: string
  tag: string
  anchorId: string
  start: number
  end: number
  status: Classification
}

interface IndexedEvidence {
  tagsByKey: Map<string, string>
  statusByAnchorId: Map<string, Classification>
  spans: IndexedSpan[]
}

function buildEvidenceIndex(result: AnalysisResult): IndexedEvidence {
  const tagsByKey = new Map<string, string>()
  const statusByAnchorId = new Map<string, Classification>()
  const spanByAnchorId = new Map<string, IndexedSpan>()
  let counter = 1

  const register = (evidence: Evidence, status: Classification) => {
    const key = evidenceKey(evidence)
    let tag = tagsByKey.get(key)
    if (!tag) {
      tag = `E${counter}`
      counter += 1
      tagsByKey.set(key, tag)
    }
    const anchorId = evidenceAnchorId(evidence)
    const previousStatus = statusByAnchorId.get(anchorId)
    const nextStatus: Classification = previousStatus === 'unclear' || status === 'unclear' ? 'unclear' : 'confirmed'
    statusByAnchorId.set(anchorId, nextStatus)

    if (validateEvidence(evidence, result.originalRequest).valid) {
      const existing = spanByAnchorId.get(anchorId)
      if (existing) {
        existing.status = nextStatus
      } else {
        spanByAnchorId.set(anchorId, {
          key,
          tag,
          anchorId,
          start: evidence.start,
          end: evidence.end,
          status: nextStatus,
        })
      }
    }
  }

  for (const req of result.confirmedRequirements) {
    for (const ev of req.evidence) register(ev, 'confirmed')
  }
  for (const req of result.unclearRequirements) {
    for (const ev of req.evidence) register(ev, 'unclear')
  }
  for (const conflict of result.contradictions) {
    register(conflict.first.evidence, 'unclear')
    register(conflict.second.evidence, 'unclear')
  }

  return { tagsByKey, statusByAnchorId, spans: Array.from(spanByAnchorId.values()) }
}

interface LineSegment {
  text: string
  highlighted: boolean
  evidenceIds: string[]
  endTags: string[]
  status: Classification
}

function splitPartsIntoLines(
  parts: ReturnType<typeof buildSourceTextParts>,
  index: IndexedEvidence,
): LineSegment[][] {
  const lines: LineSegment[][] = [[]]
  let offset = 0

  for (const part of parts) {
    const partStart = offset
    const partEnd = offset + part.text.length
    offset = partEnd

    const coveringSpans = index.spans.filter((span) => span.start <= partStart && span.end >= partEnd)
    const status: Classification = coveringSpans.some((span) => span.status === 'unclear')
      ? 'unclear'
      : 'confirmed'
    const startIds = Array.from(new Set(
      index.spans.filter((span) => span.start === partStart).map((span) => span.anchorId),
    ))
    const endTags = part.highlighted
      ? Array.from(new Set(
          index.spans.filter((span) => span.end === partEnd).map((span) => span.tag),
        ))
      : []

    const chunks = part.text.split('\n')
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i] ?? ''
      if (i > 0) lines.push([])
      const segStartIds = i === 0 ? startIds : []
      const segEndTags = i === chunks.length - 1 ? endTags : []
      if (chunk.length > 0 || !part.highlighted || segStartIds.length > 0 || segEndTags.length > 0) {
        lines[lines.length - 1]!.push({
          text: chunk,
          highlighted: part.highlighted,
          evidenceIds: segStartIds,
          endTags: segEndTags,
          status,
        })
      }
    }
  }
  return lines
}

function EvidenceList({
  requirement,
  originalRequest,
  tagsByKey,
}: {
  requirement: EvidencedRequirement
  originalRequest: string
  tagsByKey: Map<string, string>
}) {
  return (
    <ul className="space-y-3">
      {requirement.evidence.map((evidence) => {
        const validation = validateEvidence(evidence, originalRequest)
        const statusText = validation.valid ? 'Exact quote validated' : 'Evidence validation failed'
        const tag = tagsByKey.get(evidenceKey(evidence))
        return (
          <li key={`${evidence.start}-${evidence.end}-${evidence.sourceReference}`} className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8A8A91]">
              {tag && (
                <span className="rounded-[4px] border border-[#222225] bg-[#0E0E10] px-1.5 py-0.5 font-mono text-[10px] text-[#8A8A91]">
                  [{tag}]
                </span>
              )}
              <span className={validation.valid ? 'font-medium text-[#4E8A6E]' : 'font-medium text-[#C26458]'}>
                {statusText}
              </span>
              {validation.valid && (
                <a
                  className="font-medium text-[#ECECEF] underline decoration-[#323236] underline-offset-2 hover:decoration-[#ECECEF]"
                  href={`#${evidenceAnchorId(evidence)}`}
                >
                  Inspect in original request
                </a>
              )}
            </div>
            {!validation.valid && (
              <ul className="list-disc pl-5 text-[11px] leading-5 text-[#C26458]">
                {validation.issues.map((issue) => <li key={issue.code}>{issue.message}</li>)}
              </ul>
            )}
            {validation.valid ? (
              <blockquote className="border-l-2 border-[#323236] bg-[#0E0E10] px-3 py-2 text-[13px] leading-6 text-[#B4B4BC]">
                <span className="whitespace-pre-wrap">{evidence.quote}</span>
              </blockquote>
            ) : (
              <p className="text-[12px] text-[#8A8A91]">
                Stored quote is hidden because it does not validate against the original request.
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function RequirementRow({
  requirement,
  originalRequest,
  tagsByKey,
}: {
  requirement: Requirement
  originalRequest: string
  tagsByKey: Map<string, string>
}) {
  const firstEvidence = requirement.classification === 'missing' ? undefined : requirement.evidence[0]
  const firstValidation = firstEvidence ? validateEvidence(firstEvidence, originalRequest) : null
  const evidenceTags = requirement.classification === 'missing'
    ? []
    : Array.from(new Set(
        requirement.evidence
          .map((evidence) => tagsByKey.get(evidenceKey(evidence)))
          .filter((tag): tag is string => Boolean(tag)),
      ))
  const lineRef = firstEvidence ? formatLineNumber(computeLineNumber(originalRequest, firstEvidence.start)) : null

  return (
    <details className="group border-b border-[#222225] last:border-b-0">
      <summary className="flex min-h-14 cursor-pointer list-none items-start justify-between gap-3 px-4 py-3.5 transition-[background-color] duration-150 hover:bg-[#18181B] marker:content-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#ECECEF]">
        <div className="flex min-w-0 items-start gap-2.5">
          <span aria-hidden="true" className={`mt-2 size-1.5 shrink-0 rounded-full ${STATUS_DOT[requirement.classification]}`} />
          <div className="min-w-0">
            <p className="text-[13px] font-medium leading-5 text-[#ECECEF]">{requirement.description}</p>
            {requirement.classification === 'missing' ? (
              <p className="mt-1 text-[12px] text-[#8A8A91]">Not mentioned in original request</p>
            ) : firstValidation?.valid && firstEvidence ? (
              <p className="mt-1 truncate text-[12px] text-[#8A8A91]">
                &ldquo;{firstEvidence.quote}&rdquo;
                {lineRef && <span className="ml-1.5 font-mono text-[11px] text-[#8A8A91]">— Line {lineRef}</span>}
              </p>
            ) : (
              <p className="mt-1 text-[12px] text-[#C26458]">Evidence validation failed</p>
            )}
          </div>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
          {evidenceTags.map((tag) => (
            <span key={tag} className="rounded-[4px] border border-[#222225] bg-[#0E0E10] px-1.5 py-0.5 font-mono text-[10px] text-[#8A8A91]">
              {tag}
            </span>
          ))}
          <span aria-hidden="true" className="ml-0.5 font-mono text-[11px] text-[#8A8A91] transition-transform duration-150 group-open:rotate-180">
            ⌄
          </span>
        </span>
      </summary>
      <div className="space-y-3 border-t border-[#222225]/60 bg-[#0E0E10]/40 px-4 py-3.5 pl-8">
        <p className="text-[13px] leading-6 text-[#B4B4BC]">{requirement.reason}</p>
        {requirement.classification === 'missing' ? (
          <p className="border-l-2 border-[#C26458] pl-3 text-[12px] leading-5 text-[#8A8A91]">
            This decision was not mentioned in the original request. No source quote is available.
          </p>
        ) : (
          <EvidenceList requirement={requirement} originalRequest={originalRequest} tagsByKey={tagsByKey} />
        )}
      </div>
    </details>
  )
}

function RequirementGroup({
  status,
  label,
  requirements,
  originalRequest,
  tagsByKey,
}: {
  status: Classification
  label: string
  requirements: readonly Requirement[]
  originalRequest: string
  tagsByKey: Map<string, string>
}) {
  const sectionId = `${status}-requirements`
  return (
    <section id={sectionId} className="scroll-mt-6 border-b border-[#222225] last:border-b-0" aria-labelledby={`${sectionId}-heading`}>
      <header className="flex items-center justify-between gap-3 border-b border-[#222225] bg-[#111113]/60 px-4 py-2.5">
        <h3 id={`${sectionId}-heading`} className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
          {label}
        </h3>
        <span className="rounded-[4px] border border-[#222225] bg-[#0E0E10] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#ECECEF]">
          {requirements.length}
        </span>
      </header>
      {requirements.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-[#8A8A91]">No {label.toLocaleLowerCase('en-US')} were identified.</p>
      ) : (
        <div>
          {requirements.map((requirement) => (
            <RequirementRow
              key={requirement.id}
              requirement={requirement}
              originalRequest={originalRequest}
              tagsByKey={tagsByKey}
            />
          ))}
        </div>
      )}
      <span className="sr-only">Status: {status}</span>
    </section>
  )
}

function SourceRequestPane({ result, index }: { result: AnalysisResult; index: IndexedEvidence }) {
  const sourceEvidence: Evidence[] = [
    ...result.confirmedRequirements.flatMap((requirement) => requirement.evidence),
    ...result.unclearRequirements.flatMap((requirement) => requirement.evidence),
    ...result.contradictions.flatMap((conflict) => [conflict.first.evidence, conflict.second.evidence]),
  ]
  const parts = buildSourceTextParts(result.originalRequest, sourceEvidence)
  const lines = splitPartsIntoLines(parts, index)

  return (
    <section id="original-request" className="flex min-w-0 flex-col scroll-mt-6" aria-labelledby="source-request-heading">
      <div className="flex items-center justify-between gap-3 border-b border-[#222225] px-5 py-3.5">
        <div>
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
            Source request
          </p>
          <h2 id="source-request-heading" className="mt-1 text-[13px] font-medium text-[#ECECEF]">
            Client message
          </h2>
        </div>
        <span className="font-mono text-[11px] text-[#8A8A91]">
          {lines.length} {lines.length === 1 ? 'line' : 'lines'} · {result.projectType.replaceAll('-', ' ')}
        </span>
      </div>

      <div className="scrollbar-subtle overflow-x-auto px-5 py-4 font-mono text-[13px] leading-7 text-[#B4B4BC]">
        {lines.map((segments, lineIndex) => (
          <div key={`line-${lineIndex}`} className="flex items-baseline">
            <span aria-hidden="true" className="w-8 shrink-0 select-none pr-3 text-right text-[11px] text-[#8A8A91]/50">
              {formatLineNumber(lineIndex + 1)}
            </span>
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
              {segments.length === 0 ? '\u200B' : segments.map((seg, segIndex) => {
                if (!seg.highlighted) {
                  return <span key={`seg-${lineIndex}-${segIndex}`}>{seg.text}</span>
                }
                const underlineClass = seg.status === 'unclear' ? 'border-[#D49A4A]' : 'border-[#4E8A6E]'
                return (
                  <span key={`seg-${lineIndex}-${segIndex}`}>
                    {seg.evidenceIds.map((id) => <span key={id} id={id} className="scroll-mt-4" aria-hidden="true" />)}
                    {seg.text.length > 0 && (
                      <mark className={`border-b-2 bg-transparent pb-0.5 text-[#ECECEF] ${underlineClass}`}>{seg.text}</mark>
                    )}
                    {seg.endTags.map((tag) => (
                      <span
                        key={`${tag}-${segIndex}`}
                        className="ml-1 inline-block rounded-[4px] border border-[#323236] bg-[#0E0E10] px-1 py-0 text-[10px] leading-4 text-[#8A8A91]"
                      >
                        {tag}
                      </span>
                    ))}
                  </span>
                )
              })}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}

function ContradictionsSection({ result, tagsByKey }: { result: AnalysisResult; tagsByKey: Map<string, string> }) {
  return (
    <section id="potential-contradictions" className="scroll-mt-6 border-t border-[#222225]" aria-labelledby="contradictions-heading">
      <header className="flex items-center justify-between gap-3 border-b border-[#222225] bg-[#111113]/60 px-4 py-2.5">
        <h3 id="contradictions-heading" className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
          Potential contradictions
        </h3>
        <span className="rounded-[4px] border border-[#222225] bg-[#0E0E10] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#ECECEF]">
          {result.contradictions.length}
        </span>
      </header>
      {result.contradictions.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-[#8A8A91]">No potential contradictions were identified.</p>
      ) : (
        <div className="divide-y divide-[#222225]">
          {result.contradictions.map((conflict) => (
            <article key={conflict.id} className="space-y-3 px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium capitalize text-[#ECECEF]">
                  {conflict.category.replaceAll('-', ' ')}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#222225] bg-[#0E0E10] px-2 py-0.5 text-[11px] font-medium text-[#D49A4A]">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-[#D49A4A]" />
                  Human review required
                </span>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {[conflict.first, conflict.second].map((statement, idx) => {
                  const tag = tagsByKey.get(evidenceKey(statement.evidence))
                  return (
                    <div key={`${conflict.id}-${idx}`} className="min-w-0 border-l-2 border-[#D49A4A] bg-[#0E0E10] px-3 py-2">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <p className="font-mono text-[10px] uppercase tracking-wide text-[#8A8A91]">Statement {idx + 1}</p>
                        {tag && <span className="font-mono text-[10px] text-[#8A8A91]">[{tag}]</span>}
                      </div>
                      <blockquote className="whitespace-pre-wrap break-words text-[12px] leading-5 text-[#B4B4BC]">
                        {statement.statement}
                      </blockquote>
                      <a
                        className="mt-1.5 inline-block text-[11px] font-medium text-[#ECECEF] underline decoration-[#323236] underline-offset-2"
                        href={`#${evidenceAnchorId(statement.evidence)}`}
                      >
                        Inspect source span
                      </a>
                    </div>
                  )
                })}
              </div>
              <p className="text-[12px] leading-5 text-[#8A8A91]">{conflict.explanation}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

function ImpliedDependenciesSection({ result }: { result: AnalysisResult }) {
  if (result.impliedDependencies.length === 0) return null
  return (
    <section id="implied-dependencies" className="scroll-mt-6 border-t border-[#222225]" aria-labelledby="implied-dependencies-heading">
      <header className="flex items-center justify-between gap-3 border-b border-[#222225] bg-[#111113]/60 px-4 py-2.5">
        <h3 id="implied-dependencies-heading" className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
          Implied dependencies (review aid)
        </h3>
        <span className="rounded-[4px] border border-[#222225] bg-[#0E0E10] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#ECECEF]">
          {result.impliedDependencies.length}
        </span>
      </header>
      <div className="divide-y divide-[#222225]">
        {result.impliedDependencies.map((item) => (
          <article key={item.id} className="space-y-1.5 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-[#ECECEF]">{item.dependency}</p>
              <span className="font-mono text-[10px] text-[#8A8A91]">Not stated in request</span>
            </div>
            <p className="text-[12px] leading-5 text-[#8A8A91]">{item.reason}</p>
            <p className="text-[11px] text-[#8A8A91]">
              Triggered by confirmed term{' '}
              <a
                className="font-medium text-[#ECECEF] underline decoration-[#323236] underline-offset-2"
                href={`#${evidenceAnchorId(item.sourceEvidence)}`}
              >
                &ldquo;{item.triggerLabel}&rdquo;
              </a>
            </p>
          </article>
        ))}
      </div>
    </section>
  )
}

function ClarificationsReviewSection({
  result,
  clarifications,
}: {
  result: AnalysisResult
  clarifications: readonly ClientClarification[]
}) {
  if (clarifications.length === 0) return null
  return (
    <section id="clarification-answers" className="scroll-mt-6 border-t border-[#222225]" aria-labelledby="clarifications-heading">
      <header className="flex items-center justify-between gap-3 border-b border-[#222225] bg-[#111113]/60 px-4 py-2.5">
        <h3 id="clarifications-heading" className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
          Client clarifications (separate provenance)
        </h3>
        <span className="rounded-[4px] border border-[#222225] bg-[#0E0E10] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#ECECEF]">
          {clarifications.length}
        </span>
      </header>
      <div className="divide-y divide-[#222225]">
        {clarifications.map((entry) => {
          const decisionLabel = result.checklistDecisions.find((d) => d.key === entry.relatedDecisionId)?.label
          return (
            <article key={`${entry.questionId}-${entry.timestamp}`} className="space-y-1.5 px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8A8A91]">
                <span className="font-mono">{entry.questionId}{decisionLabel ? ` · ${decisionLabel}` : ''}</span>
                <span>Recorded by {entry.author} · {formatReadableTimestamp(entry.timestamp)}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-[#ECECEF]">{entry.answer}</p>
              <p className="text-[11px] text-[#8A8A91]">Clarification answer — not an exact quote from the original request.</p>
            </article>
          )
        })}
      </div>
    </section>
  )
}

export function AnalysisReviewPage({
  result,
  analysisStale = false,
  clarifications,
  onNavigateToBrief,
  onReanalyze,
}: AnalysisReviewPageProps) {
  const [filter, setFilter] = useState<ReviewFilter>('all')

  if (!result) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">Analysis review</h1>
          <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
            Review confirmed facts, unclear wording, missing decisions, and the evidence behind each finding.
          </p>
        </div>
        <PlaceholderPanel
          label="Review workspace"
          heading="No analysis to review yet"
          description="Run an analysis from the New analysis page to see source-linked requirements and unresolved decisions here."
        />
      </div>
    )
  }

  const evidenceIndex = buildEvidenceIndex(result)
  const activeClarifications = clarifications ?? result.clarifications
  const totalFindings =
    result.confirmedRequirements.length + result.unclearRequirements.length + result.missingDecisions.length

  const visibleGroups = filter === 'all'
    ? REQUIREMENT_GROUPS
    : REQUIREMENT_GROUPS.filter((group) => group.status === filter)

  const filterTabs: readonly { id: ReviewFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: totalFindings },
    { id: 'confirmed', label: 'Confirmed', count: result.confirmedRequirements.length },
    { id: 'unclear', label: 'Unclear', count: result.unclearRequirements.length },
    { id: 'missing', label: 'Missing', count: result.missingDecisions.length },
  ]

  return (
    <div className="space-y-5">
      {analysisStale && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-[6px] border border-[#D49A4A]/45 bg-[#141417] px-4 py-3 text-[12px] text-[#D49A4A] sm:flex-row sm:items-center sm:justify-between"
        >
          <span>This analysis is stale because the original request or context changed.</span>
          {onReanalyze && (
            <Button type="button" variant="secondary" className="shrink-0 self-start text-xs sm:self-auto" onClick={onReanalyze}>
              Re-run analysis
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-col gap-4 border-b border-[#222225] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">Analysis review</h1>
            <span className="rounded-[4px] border border-[#222225] bg-[#141417] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#8A8A91]">
              {totalFindings} findings identified
            </span>
            {result.detectedProjectType !== result.projectType && (
              <span className="rounded-[4px] border border-[#323236] bg-[#141417] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#ECECEF]">
                Override (detected: {result.detectedProjectType.replaceAll('-', ' ')})
              </span>
            )}
            {result.analysisContext.domainProfile && result.analysisContext.domainProfile !== 'general' && (
              <span className="rounded-[4px] border border-[#222225] bg-[#141417] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#B4B4BC]">
                Domain: {result.analysisContext.domainProfile}
              </span>
            )}
            {result.analysisContext.currencyHint && (
              <span className="rounded-[4px] border border-[#222225] bg-[#141417] px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#B4B4BC]">
                Currency hint: {result.analysisContext.currencyHint}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-[13px] text-[#B4B4BC]">
            Initial request readiness: <strong className="font-mono font-semibold tabular-nums text-[#ECECEF]">{result.readiness.percentage}%</strong>
            <span className="ml-1.5 text-[12px] text-[#8A8A91]">
              ({result.readiness.addressedDecisions} of {result.readiness.applicableDecisions} applicable decisions addressed clearly)
            </span>
          </p>
          {activeClarifications.length > 0 && (
            <p className="mt-1 text-[13px] text-[#B4B4BC]">
              After clarifications: <strong className="font-mono font-semibold tabular-nums text-[#4E8A6E]">{result.clarificationReadiness.percentage}%</strong>
              <span className="ml-1.5 text-[12px] text-[#8A8A91]">
                ({result.clarificationReadiness.addressedDecisions} of {result.clarificationReadiness.applicableDecisions} addressed or clarified — stored separately from original quotes)
              </span>
            </p>
          )}
          <p className="mt-1 max-w-2xl text-[12px] leading-5 text-[#8A8A91]">
            Readiness indicates how many applicable decisions are clearly addressed. It is not project approval or a guarantee that delivery is ready to begin.
          </p>
          {result.contextWarnings.length > 0 && (
            <ul className="mt-2 space-y-1 text-[12px] text-[#D49A4A]">
              {result.contextWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </div>

        {onNavigateToBrief && (
          <Button type="button" variant="secondary" onClick={onNavigateToBrief} className="shrink-0 self-start sm:self-auto">
            Open generated brief
          </Button>
        )}
      </div>

      <div className="overflow-hidden rounded-[6px] border border-[#222225] bg-[#141417] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:divide-x lg:divide-[#222225]">
        <SourceRequestPane result={result} index={evidenceIndex} />

        <div className="flex min-w-0 flex-col border-t border-[#222225] lg:border-t-0">
          <div className="border-b border-[#222225] px-4 pt-3.5">
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
              Findings
            </p>
            <div role="group" aria-label="Filter findings" className="scrollbar-subtle mt-2.5 flex items-center gap-4 overflow-x-auto overflow-y-hidden sm:gap-5">
              {filterTabs.map((tab) => {
                const active = filter === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(tab.id)}
                    className={`-mb-px flex min-h-9 shrink-0 items-center gap-1.5 border-b-2 text-[13px] font-medium transition-[border-color,opacity] duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#ECECEF] ${
                      active
                        ? 'border-[#ECECEF] text-[#ECECEF]'
                        : 'border-transparent text-[#8A8A91] hover:text-[#ECECEF]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="font-mono text-[11px] tabular-nums text-[#8A8A91]">{tab.count}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex-1">
            {visibleGroups.map(({ status, label, requirements }) => (
              <RequirementGroup
                key={status}
                status={status}
                label={label}
                requirements={requirements(result)}
                originalRequest={result.originalRequest}
                tagsByKey={evidenceIndex.tagsByKey}
              />
            ))}

            {filter === 'all' && (
              <>
                <ContradictionsSection result={result} tagsByKey={evidenceIndex.tagsByKey} />
                <ImpliedDependenciesSection result={result} />
                <ClarificationsReviewSection result={result} clarifications={activeClarifications} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
