import type { AnalysisResult, Classification, EvidencedRequirement, Evidence, Requirement } from '../engine/types.ts'
import { validateEvidence } from '../engine/evidenceValidator.ts'
import { PlaceholderPanel } from '../components/PlaceholderPanel.tsx'
import { SectionHeader } from '../components/SectionHeader.tsx'
import { StatusBadge } from '../components/StatusBadge.tsx'
import { Button } from '../components/Button.tsx'
import { buildSourceTextParts, evidenceAnchorId } from '../utils/sourceHighlights.ts'

interface AnalysisReviewPageProps {
  result: AnalysisResult | null
  onNavigateToBrief?: () => void
}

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

function RequirementCard({ requirement, originalRequest }: { requirement: Requirement; originalRequest: string }) {
  return (
    <details className="group border-b border-line last:border-b-0">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 marker:content-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy">
        <span className="min-w-0 text-sm font-medium leading-6 text-ink">{requirement.description}</span>
        <span className="flex shrink-0 items-center gap-3">
          <StatusBadge status={requirement.classification} />
          <span aria-hidden="true" className="text-xs text-ink-muted transition-transform group-open:rotate-180">⌄</span>
        </span>
      </summary>
      <div className="space-y-4 pb-5 pl-0 pr-1 sm:pl-4">
        <p className="text-sm leading-6 text-ink-soft">{requirement.reason}</p>
        {requirement.classification === 'missing' ? (
          <p className="border-l-2 border-missing/40 pl-3 text-sm leading-6 text-ink-muted">
            This decision was not mentioned in the original request. No source quote is available.
          </p>
        ) : (
          <EvidenceList requirement={requirement} originalRequest={originalRequest} />
        )}
      </div>
    </details>
  )
}

function EvidenceList({ requirement, originalRequest }: { requirement: EvidencedRequirement; originalRequest: string }) {
  return (
    <ul className="space-y-3">
      {requirement.evidence.map((evidence) => {
        const validation = validateEvidence(evidence, originalRequest)
        const statusText = validation.valid ? 'Exact quote validated' : 'Evidence validation failed'
        return (
          <li key={`${evidence.start}-${evidence.end}-${evidence.sourceReference}`} className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
              <span className={validation.valid ? 'font-medium text-confirmed' : 'font-medium text-missing'}>{statusText}</span>
              {validation.valid && (
                <a className="font-medium text-navy underline decoration-line-strong underline-offset-2 hover:text-navy-strong" href={`#${evidenceAnchorId(evidence)}`}>
                  Inspect in original request
                </a>
              )}
            </div>
            {!validation.valid && (
              <ul className="list-disc pl-5 text-xs leading-5 text-missing">
                {validation.issues.map((issue) => <li key={issue.code}>{issue.message}</li>)}
              </ul>
            )}
            {validation.valid ? (
              <blockquote className="border-l-2 border-navy/30 bg-canvas px-3 py-2 text-sm leading-6 text-ink-soft">
                <span className="whitespace-pre-wrap">{evidence.quote}</span>
              </blockquote>
            ) : (
              <p className="text-xs text-ink-muted">Stored quote is hidden because it does not validate against the original request.</p>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function RequirementSection({
  status,
  label,
  description,
  requirements,
  originalRequest,
}: {
  status: Classification
  label: string
  description: string
  requirements: readonly Requirement[]
  originalRequest: string
}) {
  const sectionId = `${status}-requirements`
  return (
    <section id={sectionId} className="scroll-mt-6 rounded-md border border-line bg-paper p-4 sm:p-6" aria-labelledby={`${sectionId}-heading`}>
      <header className="mb-2 flex flex-col gap-2 border-b border-line pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={`${sectionId}-heading`} className="text-base font-semibold tracking-[-0.02em] text-ink">{label}</h2>
          <p className="mt-1 text-sm leading-5 text-ink-muted">{description}</p>
        </div>
        <span className="self-start rounded-md border border-line px-2.5 py-1 text-xs font-medium tabular-nums text-ink-soft">{requirements.length}</span>
      </header>
      {requirements.length === 0 ? (
        <p className="py-4 text-sm text-ink-muted">No {label.toLocaleLowerCase('en-US')} were identified.</p>
      ) : (
        <div>
          {requirements.map((requirement) => (
            <RequirementCard key={requirement.id} requirement={requirement} originalRequest={originalRequest} />
          ))}
        </div>
      )}
      <span className="sr-only">Status: {status}</span>
    </section>
  )
}

function SourceRequest({ result }: { result: AnalysisResult }) {
  const sourceEvidence: Evidence[] = [
    ...result.confirmedRequirements.flatMap((requirement) => requirement.evidence),
    ...result.unclearRequirements.flatMap((requirement) => requirement.evidence),
    ...result.contradictions.flatMap((conflict) => [conflict.first.evidence, conflict.second.evidence]),
  ]
  const parts = buildSourceTextParts(result.originalRequest, sourceEvidence)

  return (
    <section id="original-request" className="scroll-mt-6 rounded-md border border-line bg-paper p-4 sm:p-6" aria-labelledby="source-request-heading">
      <div className="border-b border-line pb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">Original source</p>
        <h2 id="source-request-heading" className="mt-2 text-base font-semibold tracking-[-0.02em] text-ink">Client request</h2>
        <p className="mt-1 text-sm text-ink-muted">Highlighted spans match validated evidence offsets in the source text.</p>
      </div>
      <blockquote className="mt-4 overflow-x-auto whitespace-pre-wrap break-words text-sm leading-7 text-ink-soft">
        {parts.length === 0 ? result.originalRequest : parts.map((part, index) => {
          if (!part.highlighted) return <span key={`source-${index}`}>{part.text}</span>
          return (
            <span key={`source-${index}`}>
              {part.evidenceIds.map((id) => <span key={id} id={id} className="scroll-mt-4" aria-hidden="true" />)}
              <mark className="rounded-sm bg-unclear-wash px-0.5 text-ink ring-1 ring-unclear/20">{part.text}</mark>
            </span>
          )
        })}
      </blockquote>
    </section>
  )
}

function ContradictionsSection({ result }: { result: AnalysisResult }) {
  return (
    <section id="potential-contradictions" className="scroll-mt-6 rounded-md border border-line bg-paper p-4 sm:p-6" aria-labelledby="contradictions-heading">
      <header className="mb-2 flex flex-col gap-2 border-b border-line pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="contradictions-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">Potential contradictions</h2>
          <p className="mt-1 text-sm leading-5 text-ink-muted">Conflicting statements stay visible for human review.</p>
        </div>
        <span className="self-start rounded-md border border-line px-2.5 py-1 text-xs font-medium tabular-nums text-ink-soft">{result.contradictions.length}</span>
      </header>
      {result.contradictions.length === 0 ? (
        <p className="py-4 text-sm text-ink-muted">No potential contradictions were identified.</p>
      ) : (
        <div className="divide-y divide-line">
          {result.contradictions.map((conflict) => (
            <article key={conflict.id} className="space-y-4 py-4 first:pt-3 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium capitalize text-ink">{conflict.category.replaceAll('-', ' ')}</span>
                <span className="rounded-full border border-unclear/20 bg-unclear-wash px-2.5 py-1 text-xs font-medium text-unclear">Human review required</span>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {[conflict.first, conflict.second].map((statement, index) => (
                  <div key={`${conflict.id}-${index}`} className="min-w-0 border-l-2 border-unclear/40 bg-canvas px-3 py-2">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Statement {index + 1}</p>
                    <blockquote className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-soft">{statement.statement}</blockquote>
                    <a className="mt-2 inline-block text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 hover:text-navy-strong" href={`#${evidenceAnchorId(statement.evidence)}`}>
                      Inspect source span
                    </a>
                  </div>
                ))}
              </div>
              <p className="text-sm leading-6 text-ink-soft">{conflict.explanation}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

export function AnalysisReviewPage({ result, onNavigateToBrief }: AnalysisReviewPageProps) {
  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Evidence review"
        title="Analysis review"
        description="Review confirmed facts, unclear wording, missing decisions, and the evidence behind each finding."
        action={result && onNavigateToBrief ? (
          <Button type="button" variant="secondary" onClick={onNavigateToBrief}>Open generated brief</Button>
        ) : undefined}
      />

      {!result ? (
        <PlaceholderPanel
          label="Review workspace"
          heading="No analysis to review yet"
          description="Run an analysis from the New Analysis page to see source-linked requirements and unresolved decisions here."
        />
      ) : (
        <div className="space-y-6">
          <section className="rounded-md border border-line bg-paper p-4 sm:p-6" aria-labelledby="analysis-summary-heading">
            <div className="flex flex-col gap-2 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">Analysis summary</p>
                <h2 id="analysis-summary-heading" className="mt-2 text-lg font-semibold tracking-[-0.02em] text-ink">Request reviewed</h2>
              </div>
              <p className="text-sm capitalize text-ink-soft">{result.projectType.replaceAll('-', ' ')}</p>
            </div>
            <dl className="divide-y divide-line">
              {REQUIREMENT_GROUPS.map(({ status, label, requirements }) => (
                <div key={status} className="flex items-center justify-between gap-4 py-3 first:pt-4 last:pb-3">
                  <dt className="text-sm text-ink-soft">{label}</dt>
                  <dd className="flex items-center gap-3">
                    <span className="text-sm font-semibold tabular-nums text-ink">{requirements(result).length}</span>
                    <StatusBadge status={status} />
                  </dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-sm text-ink-soft">Potential contradictions</dt>
                <dd className="text-sm font-semibold tabular-nums text-ink">{result.contradictions.length}</dd>
              </div>
            </dl>
            <div className="mt-2 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm text-ink-soft">
                  Readiness: <strong className="font-semibold tabular-nums text-ink">{result.readiness.percentage}%</strong>
                  <span className="ml-1 text-xs text-ink-muted">({result.readiness.addressedDecisions} of {result.readiness.applicableDecisions} applicable decisions addressed clearly)</span>
                </p>
                <p className="mt-1 max-w-xl text-xs leading-5 text-ink-muted">Readiness indicates how many applicable decisions are clearly addressed. It is not project approval or a guarantee that delivery is ready to begin.</p>
              </div>
              <nav aria-label="Review sections" className="flex flex-wrap gap-2 text-xs">
                {[
                  ['confirmed-requirements', 'Confirmed'],
                  ['unclear-requirements', 'Unclear'],
                  ['missing-requirements', 'Missing'],
                  ['potential-contradictions', 'Conflicts'],
                  ['original-request', 'Source'],
                ].map(([id, label]) => (
                  <a key={id} href={`#${id}`} className="rounded-md border border-line px-2.5 py-1.5 font-medium text-ink-soft hover:border-line-strong hover:bg-canvas hover:text-ink">{label}</a>
                ))}
              </nav>
            </div>
          </section>

          {REQUIREMENT_GROUPS.map(({ status, label, description, requirements }) => (
            <RequirementSection
              key={status}
              status={status}
              label={label}
              description={description}
              requirements={requirements(result)}
              originalRequest={result.originalRequest}
            />
          ))}

          <ContradictionsSection result={result} />
          <SourceRequest result={result} />
        </div>
      )}
    </div>
  )
}
