import { useState, type FormEvent } from 'react'
import { MAX_CLARIFICATION_ANSWER_LENGTH, MAX_CLARIFICATION_AUTHOR_LENGTH } from '../engine/analyzeRequest.ts'
import type { AnalysisResult, Classification, ClientClarification, Evidence } from '../engine/types.ts'
import { validateEvidence } from '../engine/evidenceValidator.ts'
import type { QuestionPriority } from '../engine/questionGenerator.ts'
import { Button } from '../components/Button.tsx'
import { PlaceholderPanel } from '../components/PlaceholderPanel.tsx'
import { StatusBadge } from '../components/StatusBadge.tsx'
import type { BriefEntry, EditableBriefDocument, GeneratedBriefDocument } from '../utils/briefDocument.ts'
import {
  checklistCompletionCounts,
  filterChecklistItems,
  type ChecklistStatusFilter,
  type DeliverablesChecklist,
} from '../utils/deliverablesChecklist.ts'
import { formatReadableTimestamp } from '../utils/formatTimestamp.ts'
import { groupQuestionsByPriority, QUESTION_PRIORITY_ORDER, type QuestionWorkspace, type WorkspaceQuestion } from '../utils/questionWorkspace.ts'
import {
  copyToSystemClipboard,
  downloadMarkdownFile,
  formatAllWorkspaceMarkdown,
  formatChecklistMarkdown,
  formatProjectBriefMarkdown,
  formatQuestionsMarkdown,
  requestBrowserPrint,
  type WorkspaceExportInput,
} from '../utils/workspaceExport.ts'

type ExportFeedback = { kind: 'working' | 'success' | 'error'; message: string }

interface CitationItem {
  tag: string
  evidence: Evidence
  sectionId: string
  sectionHeading: string
  entryText: string
  lineRange: string
}

interface GeneratedBriefPageProps {
  result: AnalysisResult | null
  analysisStale?: boolean
  storageMode?: 'local-guest' | 'cloud'
  hasPersistedProject?: boolean
  clarifications?: readonly ClientClarification[]
  generated: GeneratedBriefDocument | null
  editable: EditableBriefDocument | null
  checklist: DeliverablesChecklist | null
  questionWorkspace: QuestionWorkspace | null
  onSectionEdit: (sectionId: string, changes: { heading?: string; content?: string }) => void
  onTitleEdit: (title: string) => void
  onAddNote: (text: string) => void
  onEditNote: (noteId: string, text: string) => void
  onRemoveNote: (noteId: string) => void
  onReset: () => void
  onToggleChecklistItem: (itemId: string) => void
  onAddChecklistItem: (description: string, status: Classification) => void
  onEditChecklistItem: (itemId: string, description: string) => void
  onRemoveChecklistItem: (itemId: string) => void
  onEditChecklistNote: (itemId: string, note: string) => void
  onEditQuestion: (questionId: string, wording: string) => void
  onChangeQuestionPriority: (questionId: string, priority: QuestionPriority) => void
  onToggleQuestionResolved: (questionId: string) => void
  onAddQuestion: (wording: string, priority: QuestionPriority) => void
  onRemoveQuestion: (questionId: string) => void
  onResetQuestionWording: (questionId: string) => void
  onRecordClarification?: (clarification: ClientClarification) => void
  onRemoveClarification?: (questionId: string) => void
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

function formatLineRange(text: string, start: number, end: number): string {
  const startLine = computeLineNumber(text, start)
  const endLine = computeLineNumber(text, Math.max(start, end - 1))
  const s = `L${String(startLine).padStart(2, '0')}`
  const e = `L${String(endLine).padStart(2, '0')}`
  return startLine === endLine ? s : `${s}-${e}`
}

function estimateTextareaRows(text: string, minRows = 2, maxRows = 18): number {
  const wrappedLines = text
    .split('\n')
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 72)), 0)
  return Math.min(maxRows, Math.max(minRows, wrappedLines + 1))
}

function buildBriefCitations(editable: EditableBriefDocument, originalRequest: string): {
  citations: CitationItem[]
  tagByKey: Map<string, string>
} {
  const citations: CitationItem[] = []
  const tagByKey = new Map<string, string>()
  let counter = 1

  editable.sections.forEach((section, sectionIndex) => {
    const sectionLabel = `${String(sectionIndex + 1).padStart(2, '0')} ${section.heading}`
    for (const entry of section.entries) {
      for (const evidence of entry.evidence) {
        const key = evidenceKey(evidence)
        let tag = tagByKey.get(key)
        if (!tag) {
          tag = `E${counter}`
          counter += 1
          tagByKey.set(key, tag)
          citations.push({
            tag,
            evidence,
            sectionId: section.id,
            sectionHeading: sectionLabel,
            entryText: entry.text,
            lineRange: formatLineRange(originalRequest, evidence.start, evidence.end),
          })
        }
      }
    }
  })

  return { citations, tagByKey }
}

function EvidenceReferences({ entry, originalRequest }: { entry: BriefEntry; originalRequest: string }) {
  if (entry.evidence.length === 0) return null
  return (
    <details className="mt-2">
      <summary className="inline-flex min-h-11 w-fit cursor-pointer items-center text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ECECEF]">
        Source evidence ({entry.evidence.length})
      </summary>
      <ul className="mt-2 space-y-2 border-l-2 border-[#323236] pl-3">
        {entry.evidence.map((evidence) => {
          const validation = validateEvidence(evidence, originalRequest)
          return (
            <li key={`${evidence.start}-${evidence.end}-${evidence.sourceReference}`} className="space-y-1">
              <p className={validation.valid ? 'text-xs font-medium text-[#4E8A6E]' : 'text-xs font-medium text-[#C26458]'}>
                {validation.valid ? 'Exact quote validated' : 'Evidence validation failed'}
              </p>
              {validation.valid ? (
                <blockquote className="whitespace-pre-wrap break-words text-[13px] leading-6 text-[#B4B4BC]">{evidence.quote}</blockquote>
              ) : (
                <p className="text-xs text-[#8A8A91]">Stored quote is hidden because it does not validate against the original request.</p>
              )}
              <p className="font-mono text-[11px] text-[#8A8A91]">Source {evidence.sourceReference} · UTF-16 offsets {evidence.start}–{evidence.end}</p>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

function GeneratedEntryList({
  entries,
  originalRequest,
  isOpenDecisions,
  tagByKey,
  selectedTag,
  onSelectTag,
}: {
  entries: readonly BriefEntry[]
  originalRequest: string
  isOpenDecisions: boolean
  tagByKey: Map<string, string>
  selectedTag: string | null
  onSelectTag: (tag: string) => void
}) {
  if (entries.length === 0) return null

  return (
    <div
      className={`print-hide mt-4 ${
        isOpenDecisions
          ? 'rounded-[6px] border border-[#222225] border-l-2 border-l-[#D49A4A] bg-[#141417] p-4'
          : 'border-t border-[#222225] pt-3'
      }`}
    >
      <p className="mb-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#8A8A91]">
        Generated source-backed entries
      </p>
      <ul className="space-y-3">
        {entries.map((entry) => (
          <li
            key={entry.id}
            className={isOpenDecisions ? 'border-b border-[#222225]/70 pb-3 last:border-b-0 last:pb-0' : 'border-l-2 border-[#323236] pl-3'}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-mono text-[10px] font-medium uppercase tracking-wide ${
                  entry.status === 'confirmed'
                    ? 'text-[#4E8A6E]'
                    : entry.status === 'to-be-confirmed'
                      ? 'text-[#D49A4A]'
                      : 'text-[#8A8A91]'
                }`}
              >
                {entry.status === 'confirmed' ? 'Confirmed fact' : entry.status === 'to-be-confirmed' ? 'To be confirmed' : 'Engine context'}
              </span>
              <span className="text-[11px] text-[#8A8A91]">Generated by BriefReady</span>
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-2">
              <p className="min-w-0 whitespace-pre-wrap break-words text-[13px] leading-6 text-[#ECECEF]">{entry.text}</p>
              {entry.evidence.map((ev) => {
                const tag = tagByKey.get(evidenceKey(ev))
                if (!tag) return null
                const active = selectedTag === tag
                return (
                  <button
                    key={`${ev.start}-${ev.end}-${tag}`}
                    type="button"
                    onClick={() => onSelectTag(tag)}
                    className={`inline-flex min-h-6 min-w-6 items-center justify-center rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] transition-[border-color,opacity] duration-150 ${
                      active
                        ? 'border-[#ECECEF] bg-[#18181B] text-[#ECECEF]'
                        : 'border-[#222225] bg-[#0E0E10] text-[#8A8A91] hover:border-[#323236] hover:text-[#ECECEF]'
                    }`}
                  >
                    [{tag}]
                  </button>
                )
              })}
            </div>
            <EvidenceReferences entry={entry} originalRequest={originalRequest} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function ChecklistEvidence({ evidence, originalRequest }: { evidence: readonly Evidence[]; originalRequest: string }) {
  if (evidence.length === 0) return <p className="mt-2 text-[11px] text-[#8A8A91]">No source evidence attached.</p>
  return (
    <details className="mt-2">
      <summary className="inline-flex min-h-11 w-fit cursor-pointer items-center text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ECECEF]">
        Source evidence ({evidence.length})
      </summary>
      <ul className="mt-2 space-y-2 pl-3">
        {evidence.map((item) => {
          const validation = validateEvidence(item, originalRequest)
          return (
            <li key={`${item.start}-${item.end}-${item.sourceReference}`}>
              <p className={`text-[11px] font-medium ${validation.valid ? 'text-[#4E8A6E]' : 'text-[#C26458]'}`}>
                {validation.valid ? 'Exact quote validated' : 'Evidence validation failed'}
              </p>
              {validation.valid ? (
                <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 border-[#323236] pl-2 text-xs leading-5 text-[#B4B4BC]">{item.quote}</blockquote>
              ) : (
                <p className="mt-1 text-xs text-[#8A8A91]">Stored quote is hidden because it does not validate against the original request.</p>
              )}
            </li>
          )
        })}
      </ul>
    </details>
  )
}

function parseChecklistFilter(value: string): ChecklistStatusFilter {
  if (value === 'confirmed' || value === 'unclear' || value === 'missing') return value
  return 'all'
}

function parseChecklistStatus(value: string): Classification {
  if (value === 'confirmed' || value === 'missing') return value
  return 'unclear'
}

function parseQuestionPriority(value: string): QuestionPriority {
  if (value === 'must' || value === 'nice-to-have') return value
  return 'should'
}

function QuestionEvidence({ question, originalRequest }: { question: WorkspaceQuestion; originalRequest: string }) {
  if (question.evidenceReferences.length === 0) {
    return <p className="mt-2 text-xs text-[#8A8A91]">No source evidence reference is available for this question.</p>
  }

  return (
    <details className="mt-3">
      <summary className="inline-flex min-h-11 w-fit cursor-pointer items-center text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ECECEF]">
        Evidence reference ({question.evidenceReferences.length})
      </summary>
      <ul className="mt-2 space-y-2 border-l-2 border-[#323236] pl-3">
        {question.evidenceReferences.map((evidence) => {
          const validation = validateEvidence(evidence, originalRequest)
          return (
            <li key={`${evidence.start}-${evidence.end}-${evidence.sourceReference}`}>
              <p className={`text-[11px] font-medium ${validation.valid ? 'text-[#4E8A6E]' : 'text-[#C26458]'}`}>
                {validation.valid ? 'Exact quote validated' : 'Evidence validation failed'}
              </p>
              {validation.valid ? (
                <blockquote className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-5 text-[#B4B4BC]">{evidence.quote}</blockquote>
              ) : (
                <p className="mt-1 text-xs text-[#8A8A91]">Stored quote is hidden because it does not validate against the original request.</p>
              )}
              <p className="mt-1 font-mono text-[11px] text-[#8A8A91]">Source {evidence.sourceReference} · offsets {evidence.start}–{evidence.end}</p>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

const QUESTION_GROUP_LABELS: Readonly<Record<QuestionPriority, string>> = {
  must: 'Must',
  should: 'Should',
  'nice-to-have': 'Nice to have',
}

function ClarificationAnswerBox({
  questionId,
  relatedDecisionId,
  existing,
  analysisStale,
  onSave,
  onRemove,
}: {
  questionId: string
  relatedDecisionId: string | null
  existing: ClientClarification | undefined
  analysisStale: boolean
  onSave: (clarification: ClientClarification) => void
  onRemove: (questionId: string) => void
}) {
  const [answerDraft, setAnswerDraft] = useState(existing?.answer ?? '')
  const [authorDraft, setAuthorDraft] = useState(existing?.author ?? 'Client')
  const [validationError, setValidationError] = useState<string | null>(null)

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (analysisStale) {
      setValidationError('Re-run analysis before recording clarifications for updated request or context.')
      return
    }
    const trimmedAnswer = answerDraft.trim()
    if (trimmedAnswer.length === 0) {
      setValidationError('Enter a clarification answer before saving.')
      return
    }
    if (trimmedAnswer.length > MAX_CLARIFICATION_ANSWER_LENGTH) {
      setValidationError(`Clarification answer must be ${MAX_CLARIFICATION_ANSWER_LENGTH} characters or fewer.`)
      return
    }
    setValidationError(null)
    onSave({
      questionId,
      relatedDecisionId: relatedDecisionId ?? undefined,
      answer: trimmedAnswer,
      author: (authorDraft.trim() || 'Client').slice(0, MAX_CLARIFICATION_AUTHOR_LENGTH),
      timestamp: new Date().toISOString(),
    })
  }

  const authorInputId = `clarification-author-${questionId}`
  const answerInputId = `clarification-answer-${questionId}`

  return (
    <div className="mt-3 rounded-[6px] border border-[#222225] bg-[#111113]/60 p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[11px] text-[#8A8A91]">
        <span className="min-w-0 break-words font-mono uppercase tracking-[0.08em]">Client clarification · Separate provenance</span>
        {existing && (
          <span>Recorded by {existing.author} · {formatReadableTimestamp(existing.timestamp)}</span>
        )}
      </div>
      {existing && (
        <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-5 text-[#ECECEF]">
          {existing.answer}
        </p>
      )}
      <p className="mt-1 text-[11px] text-[#8A8A91]">
        Clarification answers are stored separately and are never treated as quotes from the original request.
      </p>
      {analysisStale && (
        <p role="status" className="mt-2 text-[11px] font-medium text-[#D49A4A]">
          Analysis is stale. Re-run analysis before saving or updating clarifications.
        </p>
      )}
      <form onSubmit={handleSave} className="print-hide mt-2.5 space-y-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[160px_minmax(0,1fr)]">
          <div className="space-y-1">
            <label htmlFor={authorInputId} className="block text-[11px] font-medium text-[#8A8A91]">
              Author
            </label>
            <input
              id={authorInputId}
              value={authorDraft}
              maxLength={MAX_CLARIFICATION_AUTHOR_LENGTH}
              disabled={analysisStale}
              onChange={(event) => {
                setAuthorDraft(event.currentTarget.value)
                if (validationError) setValidationError(null)
              }}
              placeholder="Client"
              className="min-h-8 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-2.5 text-xs text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={answerInputId} className="block text-[11px] font-medium text-[#8A8A91]">
                Clarification answer
              </label>
              <span className="font-mono text-[10px] tabular-nums text-[#8A8A91]">
                {answerDraft.length} / {MAX_CLARIFICATION_ANSWER_LENGTH}
              </span>
            </div>
            <input
              id={answerInputId}
              value={answerDraft}
              maxLength={MAX_CLARIFICATION_ANSWER_LENGTH}
              disabled={analysisStale}
              aria-invalid={Boolean(validationError)}
              onChange={(event) => {
                setAnswerDraft(event.currentTarget.value)
                if (validationError) setValidationError(null)
              }}
              placeholder="Record answer with separate provenance..."
              className="min-h-8 w-full min-w-0 rounded-[6px] border border-[#222225] bg-[#0E0E10] px-2.5 text-xs text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
        </div>
        {validationError && (
          <p role="alert" className="text-[11px] font-medium text-[#D48379]">
            {validationError}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            variant="secondary"
            className="min-h-8 px-2.5 py-1 text-xs"
            disabled={analysisStale}
          >
            {existing ? 'Update clarification' : 'Save clarification'}
          </Button>
          {existing && (
            <Button
              type="button"
              variant="quiet"
              className="min-h-8 px-2 py-1 text-xs"
              onClick={() => {
                setAnswerDraft('')
                setValidationError(null)
                onRemove(questionId)
              }}
            >
              Remove clarification
            </Button>
          )}
        </div>
      </form>
    </div>
  )
}

function ClientQuestionsEditor({
  workspace,
  result,
  clarifications,
  analysisStale,
  onEdit,
  onChangePriority,
  onToggleResolved,
  onAdd,
  onRemove,
  onResetWording,
  onRecordClarification,
  onRemoveClarification,
}: {
  workspace: QuestionWorkspace
  result: AnalysisResult
  clarifications: readonly ClientClarification[]
  analysisStale: boolean
  onEdit: (questionId: string, wording: string) => void
  onChangePriority: (questionId: string, priority: QuestionPriority) => void
  onToggleResolved: (questionId: string) => void
  onAdd: (wording: string, priority: QuestionPriority) => void
  onRemove: (questionId: string) => void
  onResetWording: (questionId: string) => void
  onRecordClarification?: (clarification: ClientClarification) => void
  onRemoveClarification?: (questionId: string) => void
}) {
  const [questionDraft, setQuestionDraft] = useState('')
  const [priorityDraft, setPriorityDraft] = useState<QuestionPriority>('should')
  const addQuestion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (questionDraft.trim().length === 0) return
    onAdd(questionDraft, priorityDraft)
    setQuestionDraft('')
  }

  return (
    <section className="print-surface print-section min-w-0 rounded-[6px] border border-[#222225] bg-[#141417] p-4 sm:p-5" aria-labelledby="client-questions-heading">
      <div className="border-b border-[#222225] pb-3.5">
        <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">Next steps</p>
        <h2 id="client-questions-heading" className="mt-1.5 text-[15px] font-semibold tracking-[-0.02em] text-[#ECECEF]">Client questions</h2>
        <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">Generated questions remain private to this workspace until you choose to use them.</p>
      </div>

      {workspace.items.length === 0 ? (
        <p className="py-5 text-[13px] text-[#8A8A91]">There are no open questions for this analysis. You can add a private question below if useful.</p>
      ) : (
        <div className="divide-y divide-[#222225]">
          {groupQuestionsByPriority(workspace).map(({ priority, questions }) => (
            <section key={priority} className="py-4 first:pt-4" aria-labelledby={`question-priority-${priority}`}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h3 id={`question-priority-${priority}`} className="text-[13px] font-semibold text-[#ECECEF]">{QUESTION_GROUP_LABELS[priority]}</h3>
                <span className="rounded-[4px] border border-[#222225] bg-[#0E0E10] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#8A8A91]">{questions.length}</span>
              </div>
              <ul className="divide-y divide-[#222225]">
                {questions.map((question) => {
                  const decisionLabel = result.checklistDecisions.find((decision) => decision.key === question.relatedDecisionId)?.label
                  return (
                    <li key={question.id} className="print-question-item py-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                        <label className="print-hide flex min-h-11 min-w-24 items-center gap-2 pt-2 text-xs font-medium text-[#B4B4BC]">
                          <input
                            type="checkbox"
                            checked={question.resolved}
                            onChange={() => onToggleResolved(question.id)}
                            aria-label={`${question.resolved ? 'Reopen' : 'Resolve'} question: ${question.wording}`}
                            className="size-4 accent-[#4E8A6E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ECECEF]"
                          />
                          {question.resolved ? 'Resolved' : 'Open'}
                        </label>
                        <span className="print-only hidden min-w-24 pt-2 text-xs font-medium text-[#B4B4BC]">{question.resolved ? 'Resolved' : 'Open'}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-[11px] text-[#8A8A91]">{question.origin === 'engine' ? 'Generated by analysis' : 'Added by you'}</span>
                            <div className="flex items-center gap-2">
                              <label htmlFor={`question-priority-${question.id}`} className="sr-only">Priority for question</label>
                              <select
                                id={`question-priority-${question.id}`}
                                value={question.priority}
                                onChange={(event) => onChangePriority(question.id, parseQuestionPriority(event.currentTarget.value))}
                                className="print-hide min-h-11 rounded-md border border-line bg-paper px-2 text-xs text-[#ECECEF] focus:border-[#ECECEF] focus:outline-none"
                              >
                                {QUESTION_PRIORITY_ORDER.map((value) => <option key={value} value={value}>{QUESTION_GROUP_LABELS[value]}</option>)}
                              </select>
                              {question.origin === 'user' && (
                                <Button type="button" variant="quiet" className="min-h-11 px-2 text-xs" onClick={() => onRemove(question.id)}>Delete</Button>
                              )}
                            </div>
                          </div>
                          <label htmlFor={`question-wording-${question.id}`} className="mt-3 block text-xs font-medium text-[#8A8A91]">Question wording</label>
                          <textarea
                            id={`question-wording-${question.id}`}
                            value={question.wording}
                            onChange={(event) => onEdit(question.id, event.currentTarget.value)}
                            rows={2}
                            className={`print-hide mt-1 block min-h-16 w-full resize-y rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 py-2 text-[13px] leading-6 focus:border-[#ECECEF] focus:outline-none ${question.resolved ? 'text-[#8A8A91] line-through' : 'text-[#ECECEF]'}`}
                          />
                          <p className={`print-only hidden mt-1 whitespace-pre-wrap text-[13px] leading-6 ${question.resolved ? 'text-[#8A8A91] line-through' : 'text-[#ECECEF]'}`}>{question.wording}</p>
                          {question.origin === 'engine' && (
                            <div className="print-hide mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span className="text-[11px] text-[#8A8A91]">
                                {question.wordingEdited ? 'Edited by you · original engine question retained' : 'Original engine wording'}
                              </span>
                              {question.wordingEdited && (
                                <button
                                  type="button"
                                  className="inline-flex min-h-11 items-center text-xs font-medium text-[#ECECEF] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ECECEF]"
                                  onClick={() => onResetWording(question.id)}
                                >
                                  Reset wording
                                </button>
                              )}
                            </div>
                          )}
                          <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                            <dt className="font-medium text-[#8A8A91]">Related decision</dt>
                            <dd className="text-[#B4B4BC]">{decisionLabel ?? (question.relatedDecisionId ?? 'User-authored question')}</dd>
                            <dt className="font-medium text-[#8A8A91]">Reason for asking</dt>
                            <dd className="leading-5 text-[#B4B4BC]">{question.reason}</dd>
                          </dl>
                          <QuestionEvidence question={question} originalRequest={result.originalRequest} />
                          {onRecordClarification && onRemoveClarification && (() => {
                            const normalizedQuestionId = question.origin === 'engine'
                              ? question.id.replace(/^engine-/u, '')
                              : question.id
                            const existingClarification = clarifications.find((entry) =>
                              entry.questionId === normalizedQuestionId,
                            )
                            return (
                              <ClarificationAnswerBox
                                key={`${normalizedQuestionId}:${existingClarification?.timestamp ?? 'none'}:${existingClarification?.answer ?? ''}:${existingClarification?.author ?? ''}`}
                                questionId={normalizedQuestionId}
                                relatedDecisionId={question.relatedDecisionId}
                                existing={existingClarification}
                                analysisStale={analysisStale}
                                onSave={onRecordClarification}
                                onRemove={onRemoveClarification}
                              />
                            )
                          })()}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <form onSubmit={addQuestion} className="print-hide mt-2 border-t border-[#222225] pt-4">
        <p className="text-[13px] font-medium text-[#ECECEF]">Add a private question</p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <label htmlFor="new-client-question" className="sr-only">Your question</label>
          <textarea
            id="new-client-question"
            value={questionDraft}
            onChange={(event) => setQuestionDraft(event.currentTarget.value)}
            rows={2}
            placeholder="Write a question for your own planning..."
            className="min-h-16 min-w-0 resize-y rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 py-2 text-[13px] leading-6 text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none"
          />
          <label htmlFor="new-client-question-priority" className="sr-only">Question priority</label>
          <select
            id="new-client-question-priority"
            value={priorityDraft}
            onChange={(event) => setPriorityDraft(parseQuestionPriority(event.currentTarget.value))}
            className="min-h-11 rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] focus:border-[#ECECEF] focus:outline-none"
          >
            {QUESTION_PRIORITY_ORDER.map((priority) => <option key={priority} value={priority}>{QUESTION_GROUP_LABELS[priority]}</option>)}
          </select>
          <Button type="submit" variant="secondary" disabled={questionDraft.trim().length === 0}>Add question</Button>
        </div>
      </form>
    </section>
  )
}

function DeliverablesChecklistEditor({
  checklist,
  originalRequest,
  onToggle,
  onAdd,
  onEdit,
  onRemove,
  onEditNote,
}: {
  checklist: DeliverablesChecklist
  originalRequest: string
  onToggle: (itemId: string) => void
  onAdd: (description: string, status: Classification) => void
  onEdit: (itemId: string, description: string) => void
  onRemove: (itemId: string) => void
  onEditNote: (itemId: string, note: string) => void
}) {
  const [filter, setFilter] = useState<ChecklistStatusFilter>('all')
  const [descriptionDraft, setDescriptionDraft] = useState('')
  const [statusDraft, setStatusDraft] = useState<Classification>('unclear')
  const counts = checklistCompletionCounts(checklist)
  const visibleItems = filterChecklistItems(checklist, filter)

  const addItem = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (descriptionDraft.trim().length === 0) return
    onAdd(descriptionDraft, statusDraft)
    setDescriptionDraft('')
  }

  return (
    <section className="print-surface print-section min-w-0 rounded-[6px] border border-[#222225] bg-[#141417] p-4 sm:p-5" aria-labelledby="deliverables-checklist-heading">
      <div className="flex flex-col gap-3 border-b border-[#222225] pb-3.5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">Project tracking</p>
          <h2 id="deliverables-checklist-heading" className="mt-1.5 text-[15px] font-semibold tracking-[-0.02em] text-[#ECECEF]">Deliverables checklist</h2>
          <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">Completion is your tracking state; it does not change the analysis status.</p>
        </div>
        <p className="font-mono text-xs tabular-nums text-[#8A8A91]" aria-live="polite">
          <span className="font-semibold text-[#4E8A6E]">{counts.completed} completed</span>
          <span className="mx-2 text-[#323236]">·</span>
          <span>{counts.outstanding} outstanding</span>
        </p>
      </div>

      <div className="print-hide flex flex-col gap-3 border-b border-[#222225] py-3 sm:flex-row sm:items-center sm:justify-between">
        <label htmlFor="checklist-filter" className="text-[13px] font-medium text-[#ECECEF]">Filter by status</label>
        <select
          id="checklist-filter"
          value={filter}
          onChange={(event) => setFilter(parseChecklistFilter(event.currentTarget.value))}
          className="min-h-9 rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] focus:border-[#ECECEF] focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="confirmed">Confirmed</option>
          <option value="unclear">Unclear</option>
          <option value="missing">Missing</option>
        </select>
      </div>

      <ul className="divide-y divide-[#222225]">
        {visibleItems.map((item) => (
          <li key={item.id} className="print-checklist-item py-4 first:pt-3 last:pb-3">
            <div className="flex items-start gap-3">
              <label className="print-hide grid size-11 shrink-0 place-items-center">
                <input
                  type="checkbox"
                  checked={item.completed}
                  onChange={() => onToggle(item.id)}
                  aria-label={`Mark ${item.description} ${item.completed ? 'incomplete' : 'complete'}`}
                  className="size-4 accent-[#4E8A6E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ECECEF]"
                />
              </label>
              <span className="print-only hidden min-w-20 text-xs font-medium text-[#8A8A91]">{item.completed ? '[x] Complete' : '[ ] Outstanding'}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  {item.origin === 'user' ? (
                    <>
                      <input
                        aria-label="User-authored checklist item description"
                        value={item.description}
                        onChange={(event) => onEdit(item.id, event.currentTarget.value)}
                        className="print-hide min-h-9 min-w-0 flex-1 border-b border-[#222225] bg-transparent px-0 py-1 text-[13px] font-medium text-[#ECECEF] focus:border-[#ECECEF] focus:outline-none"
                      />
                      <span className="print-only hidden min-w-0 flex-1 text-[13px] font-medium text-[#ECECEF]">{item.description}</span>
                    </>
                  ) : (
                    <span className={`min-w-0 text-[13px] font-medium leading-6 ${item.completed ? 'text-[#8A8A91] line-through' : 'text-[#ECECEF]'}`}>{item.description}</span>
                  )}
                  <span className="flex shrink-0 flex-wrap items-center gap-2">
                    <StatusBadge status={item.status} />
                    <span className="font-mono text-[10px] text-[#8A8A91]">{item.statusSource === 'engine' ? 'Analysis' : 'Set by you'}</span>
                  </span>
                </div>
                {item.origin === 'user' && (
                  <div className="mt-2 flex justify-end">
                    <Button type="button" variant="quiet" className="print-hide min-h-11 px-2 text-xs" onClick={() => onRemove(item.id)}>Remove item</Button>
                  </div>
                )}
                <ChecklistEvidence evidence={item.evidence} originalRequest={originalRequest} />
                <label className="print-hide mt-3 block text-[11px] font-medium text-[#8A8A91]" htmlFor={`checklist-note-${item.id}`}>Note</label>
                <textarea
                  id={`checklist-note-${item.id}`}
                  value={item.note}
                  onChange={(event) => onEditNote(item.id, event.currentTarget.value)}
                  rows={1}
                  placeholder="Add a note..."
                  className="print-hide mt-1 block min-h-11 w-full resize-y rounded-[6px] border border-[#222225] bg-[#0E0E10] px-2.5 py-1.5 text-xs leading-5 text-[#B4B4BC] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none"
                />
                {item.note && <p className="print-only hidden mt-2 whitespace-pre-wrap text-xs leading-5 text-[#B4B4BC]">Note: {item.note}</p>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {visibleItems.length === 0 && <p className="py-5 text-[13px] text-[#8A8A91]">No checklist items match this status.</p>}

      <form onSubmit={addItem} className="print-hide mt-3 border-t border-[#222225] pt-4">
        <p className="text-[13px] font-medium text-[#ECECEF]">Add your own checklist item</p>
        <p className="mt-1 text-xs leading-5 text-[#8A8A91]">User-added items are separate from analysis requirements and have no source evidence.</p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <label className="sr-only" htmlFor="new-checklist-item">Checklist item description</label>
          <input
            id="new-checklist-item"
            value={descriptionDraft}
            onChange={(event) => setDescriptionDraft(event.currentTarget.value)}
            placeholder="Describe a follow-up item..."
            className="min-h-9 min-w-0 rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none"
          />
          <label className="sr-only" htmlFor="new-checklist-status">User-assigned status</label>
          <select
            id="new-checklist-status"
            value={statusDraft}
            onChange={(event) => setStatusDraft(parseChecklistStatus(event.currentTarget.value))}
            className="min-h-9 rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] focus:border-[#ECECEF] focus:outline-none"
          >
            <option value="confirmed">Confirmed</option>
            <option value="unclear">Unclear</option>
            <option value="missing">Missing</option>
          </select>
          <Button type="submit" variant="secondary" disabled={descriptionDraft.trim().length === 0}>Add item</Button>
        </div>
        <p className="mt-2 text-[11px] text-[#8A8A91]">The selected status is user-assigned and does not change engine classifications.</p>
      </form>
    </section>
  )
}

function EvidenceInspectorRail({
  citations,
  selectedTag,
  onSelectTag,
  originalRequest,
}: {
  citations: CitationItem[]
  selectedTag: string | null
  onSelectTag: (tag: string) => void
  originalRequest: string
}) {
  const active = citations.find((c) => c.tag === selectedTag) ?? citations[0] ?? null
  const activeValidation = active ? validateEvidence(active.evidence, originalRequest) : null

  return (
    <aside className="print-hide min-w-0 space-y-4 lg:sticky lg:top-6 lg:self-start" aria-label="Evidence inspector">
      <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
        Evidence inspector
      </p>

      {!active ? (
        <div className="rounded-[6px] border border-[#222225] bg-[#141417] p-4">
          <p className="text-[13px] text-[#8A8A91]">No source citations available for this analysis.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-[6px] border border-[#222225] bg-[#141417] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold text-[#ECECEF]">Evidence [{active.tag}]</p>
              <span className="font-mono text-[11px] text-[#8A8A91]">Request : {active.lineRange}</span>
            </div>
            {activeValidation?.valid ? (
              <blockquote className="mt-3 whitespace-pre-wrap break-words text-[13px] italic leading-6 text-[#B4B4BC]">
                &ldquo;{active.evidence.quote}&rdquo;
              </blockquote>
            ) : (
              <p className="mt-3 text-xs text-[#C26458]">
                Stored quote is hidden because it does not validate against the original request.
              </p>
            )}
            <div className="mt-3 border-t border-[#222225] pt-2.5 font-mono text-[11px] text-[#8A8A91]">
              Linked to: <span className="text-[#ECECEF]">{active.sectionHeading}</span>
            </div>
          </div>

          {citations.length > 1 && (
            <ul className="space-y-1">
              {citations.map((item) => {
                const isSelected = item.tag === active.tag
                return (
                  <li key={item.tag}>
                    <button
                      type="button"
                      onClick={() => onSelectTag(item.tag)}
                      className={`flex w-full min-w-0 items-center gap-2 rounded-[6px] border px-2.5 py-2 text-left text-[12px] transition-[border-color,opacity,background-color] duration-150 ${
                        isSelected
                          ? 'border-[#323236] bg-[#141417] text-[#ECECEF]'
                          : 'border-transparent text-[#8A8A91] hover:border-[#222225] hover:bg-[#141417] hover:text-[#ECECEF]'
                      }`}
                    >
                      <span className="font-mono text-[11px] text-[#8A8A91]">[{item.tag}]</span>
                      <span className="min-w-0 flex-1 truncate">{item.entryText}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </aside>
  )
}

export function GeneratedBriefPage({
  result,
  analysisStale = false,
  storageMode = 'local-guest',
  hasPersistedProject = false,
  clarifications,
  generated,
  editable,
  checklist,
  questionWorkspace,
  onSectionEdit,
  onTitleEdit,
  onAddNote,
  onEditNote,
  onRemoveNote,
  onReset,
  onToggleChecklistItem,
  onAddChecklistItem,
  onEditChecklistItem,
  onRemoveChecklistItem,
  onEditChecklistNote,
  onEditQuestion,
  onChangeQuestionPriority,
  onToggleQuestionResolved,
  onAddQuestion,
  onRemoveQuestion,
  onResetQuestionWording,
  onRecordClarification,
  onRemoveClarification,
}: GeneratedBriefPageProps) {
  const [noteDraft, setNoteDraft] = useState('')
  const [exportFeedback, setExportFeedback] = useState<ExportFeedback | null>(null)
  const [selectedCitationTag, setSelectedCitationTag] = useState<string | null>(null)

  const addNote = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (noteDraft.trim().length === 0) return
    onAddNote(noteDraft)
    setNoteDraft('')
  }

  const hasEdits = Boolean(editable && (
    editable.titleEdited || editable.sections.some((section) => section.isEdited) || editable.userNotes.length > 0
  ))
  const exportInput: WorkspaceExportInput | null = result && editable && checklist && questionWorkspace
    ? { result, brief: editable, checklist, questions: questionWorkspace }
    : null

  const copyContent = async (label: string, createContent: (input: WorkspaceExportInput) => string) => {
    if (!exportInput) return
    setExportFeedback({ kind: 'working', message: `Copying ${label}...` })
    try {
      const outcome = await copyToSystemClipboard(createContent(exportInput))
      setExportFeedback(outcome.copied
        ? { kind: 'success', message: `${label} copied to the clipboard.` }
        : { kind: 'error', message: outcome.message })
    } catch {
      setExportFeedback({ kind: 'error', message: `${label} could not be copied. Try again or check browser clipboard permissions.` })
    }
  }

  const downloadCurrentMarkdown = () => {
    if (!exportInput) return
    setExportFeedback({ kind: 'working', message: 'Preparing the Markdown download...' })
    try {
      const markdown = formatAllWorkspaceMarkdown(exportInput)
      const filename = downloadMarkdownFile(markdown, exportInput.brief.title)
      setExportFeedback({ kind: 'success', message: `Markdown download started: ${filename}` })
    } catch {
      setExportFeedback({ kind: 'error', message: 'The Markdown download could not be started. Try again.' })
    }
  }

  const printCurrentWorkspace = () => {
    const requested = requestBrowserPrint()
    setExportFeedback(requested
      ? { kind: 'success', message: 'Print dialog requested. Choose Save as PDF in your browser if needed.' }
      : { kind: 'error', message: 'The browser print dialog could not be opened.' })
  }

  const handleReset = () => {
    setExportFeedback(null)
    onReset()
  }

  if (!result || !generated || !editable || !checklist || !questionWorkspace) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">Generated brief</h1>
          <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
            Edit the working document while keeping engine-generated facts and their source evidence visible.
          </p>
        </div>
        <PlaceholderPanel
          label="Brief editor"
          heading="No analysis to build a brief from yet"
          description="Run an analysis first. The brief uses confirmed requirements as facts and marks unresolved decisions to be confirmed."
        />
      </div>
    )
  }

  const { citations, tagByKey } = buildBriefCitations(editable, result.originalRequest)
  const activeClarifications = clarifications ?? result.clarifications

  return (
    <div className="min-w-0 space-y-6">
      {analysisStale && (
        <div
          role="status"
          className="print-hide rounded-[6px] border border-[#D49A4A]/45 bg-[#141417] px-4 py-2.5 text-[12px] text-[#D49A4A]"
        >
          This brief is based on an earlier request or context. Re-run analysis from New analysis to refresh findings.
        </div>
      )}
      <div className="print-hide flex flex-col gap-4 border-b border-[#222225] pb-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">Generated brief</h1>
            <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
              {hasPersistedProject
                ? storageMode === 'cloud'
                  ? 'Changes autosave to your private Supabase workspace. Check the save status in the header, or export as Markdown anytime.'
                  : 'Changes autosave locally in this browser only (not synced to the cloud). Export the workspace as Markdown before clearing browser data.'
                : 'Edits stay in this browser session and are not saved automatically. Export the workspace before leaving.'}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
            <Button type="button" variant="secondary" className="whitespace-nowrap" disabled={!hasEdits} onClick={handleReset}>Reset brief edits</Button>
            <Button type="button" variant="secondary" className="whitespace-nowrap" onClick={downloadCurrentMarkdown}>Download .md</Button>
            <Button type="button" variant="secondary" className="whitespace-nowrap" onClick={printCurrentWorkspace}>Print / Save PDF</Button>
            <Button type="button" variant="primary" className="whitespace-nowrap" onClick={() => void copyContent('Workspace content', formatAllWorkspaceMarkdown)}>Copy all</Button>
          </div>
        </div>

        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <p className="min-w-0 text-[12px] text-[#8A8A91]">
            Reset restores the generated title and brief section text, and removes working notes. Checklist and client question edits are kept.
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
            <Button type="button" variant="quiet" className="whitespace-nowrap border border-[#222225] px-2.5 text-xs" onClick={() => void copyContent('Project brief', (input) => formatProjectBriefMarkdown(input.brief, input.result.originalRequest))}>Copy brief</Button>
            <Button type="button" variant="quiet" className="whitespace-nowrap border border-[#222225] px-2.5 text-xs" onClick={() => void copyContent('Deliverables checklist', (input) => formatChecklistMarkdown(input.checklist, input.result.originalRequest))}>Copy checklist</Button>
            <Button type="button" variant="quiet" className="whitespace-nowrap border border-[#222225] px-2.5 text-xs" onClick={() => void copyContent('Client questions', formatQuestionsMarkdown)}>Copy questions</Button>
          </div>
        </div>

        {exportFeedback && (
          <p
            className={`text-[13px] ${exportFeedback.kind === 'error' ? 'text-[#C26458]' : exportFeedback.kind === 'success' ? 'text-[#4E8A6E]' : 'text-[#8A8A91]'}`}
            role={exportFeedback.kind === 'error' ? 'alert' : 'status'}
            aria-live={exportFeedback.kind === 'error' ? 'assertive' : 'polite'}
          >
            {exportFeedback.message}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          <article className="print-document w-full min-w-0 overflow-hidden rounded-[6px] border border-[#222225] bg-[#141417]" aria-label="Editable project brief">
            <header className="border-b border-[#222225] bg-[#111113] px-5 py-4">
              <label htmlFor="brief-title" className="print-hide font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
                Document title
              </label>
              <input
                id="brief-title"
                value={editable.title}
                onChange={(event) => onTitleEdit(event.currentTarget.value)}
                className="print-hide mt-1.5 block w-full border-0 bg-transparent p-0 text-[20px] font-semibold tracking-[-0.025em] text-[#ECECEF] focus:outline-none focus:ring-2 focus:ring-[#ECECEF]"
              />
              <h1 className="print-only hidden mt-2 text-2xl font-semibold tracking-[-0.025em] text-[#ECECEF]">{editable.title}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#8A8A91]">
                <span>Generated from the current analysis · {result.projectType.replaceAll('-', ' ')}</span>
                {editable.titleEdited && <span className="font-mono text-[11px] text-[#ECECEF]">Edited by you</span>}
              </div>
            </header>

            <div className="divide-y divide-[#222225] px-5">
              {editable.sections.map((section, index) => {
                const sectionNumber = String(index + 1).padStart(2, '0')
                const isOpenDecisions = section.id === 'open-decisions'
                return (
                  <section key={section.id} className="print-section py-5 first:pt-5">
                    <div className="print-hide flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor={`brief-heading-${section.id}`} className="print-hide font-mono text-[11px] font-medium text-[#8A8A91]">
                        {sectionNumber}
                      </label>
                      <span className={`font-mono text-[11px] ${section.isEdited ? 'text-[#ECECEF]' : 'text-[#8A8A91]'}`}>
                        {section.isEdited ? 'Edited by you' : 'Engine generated'}
                      </span>
                    </div>
                    <input
                      id={`brief-heading-${section.id}`}
                      value={section.heading}
                      onChange={(event) => onSectionEdit(section.id, { heading: event.currentTarget.value })}
                      className="print-hide mt-1 block min-h-9 w-full border-b border-[#222225] bg-transparent px-0 py-1.5 text-[15px] font-semibold tracking-[-0.02em] text-[#ECECEF] focus:border-[#ECECEF] focus:outline-none"
                    />
                    <h2 className="print-only print-section-heading hidden text-lg font-semibold text-[#ECECEF]">{section.heading}</h2>
                    <label htmlFor={`brief-content-${section.id}`} className="print-hide mt-3 block text-xs font-medium text-[#8A8A91]">Brief text</label>
                    <textarea
                      id={`brief-content-${section.id}`}
                      value={section.content}
                      onChange={(event) => onSectionEdit(section.id, { content: event.currentTarget.value })}
                      rows={estimateTextareaRows(section.content)}
                      className="print-hide mt-1.5 block min-h-20 w-full resize-y rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 py-2.5 text-[13px] leading-6 text-[#B4B4BC] focus:border-[#ECECEF] focus:outline-none"
                    />
                    <p className="print-only hidden mt-2 whitespace-pre-wrap break-words text-[13px] leading-6 text-[#B4B4BC]">{section.content}</p>
                    {section.isEdited && (
                      <p className="mt-2 text-xs leading-5 text-[#ECECEF]">
                        This section contains user-authored edits. The generated source-backed entries below remain unchanged.
                      </p>
                    )}
                    <GeneratedEntryList
                      entries={section.entries}
                      originalRequest={result.originalRequest}
                      isOpenDecisions={isOpenDecisions}
                      tagByKey={tagByKey}
                      selectedTag={selectedCitationTag}
                      onSelectTag={setSelectedCitationTag}
                    />
                  </section>
                )
              })}
            </div>
          </article>

          <DeliverablesChecklistEditor
            checklist={checklist}
            originalRequest={result.originalRequest}
            onToggle={onToggleChecklistItem}
            onAdd={onAddChecklistItem}
            onEdit={onEditChecklistItem}
            onRemove={onRemoveChecklistItem}
            onEditNote={onEditChecklistNote}
          />

          <ClientQuestionsEditor
            workspace={questionWorkspace}
            result={result}
            clarifications={activeClarifications}
            analysisStale={analysisStale}
            onEdit={onEditQuestion}
            onChangePriority={onChangeQuestionPriority}
            onToggleResolved={onToggleQuestionResolved}
            onAdd={onAddQuestion}
            onRemove={onRemoveQuestion}
            onResetWording={onResetQuestionWording}
            onRecordClarification={onRecordClarification}
            onRemoveClarification={onRemoveClarification}
          />

          <section className="print-surface print-section min-w-0 rounded-[6px] border border-[#222225] bg-[#141417] p-4 sm:p-5" aria-labelledby="user-notes-heading">
            <div className="border-b border-[#222225] pb-3.5">
              <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">User-authored</p>
              <h2 id="user-notes-heading" className="mt-1.5 text-[15px] font-semibold tracking-[-0.02em] text-[#ECECEF]">Working notes</h2>
              <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">Notes are kept separate from analysis findings and have no source evidence.</p>
            </div>
            <ul className="divide-y divide-[#222225]">
              {editable.userNotes.map((note, index) => (
                <li key={note.id} className="print-section flex flex-col gap-3 py-4 sm:flex-row sm:items-start">
                  <label className="print-hide min-w-28 pt-2 font-mono text-[11px] font-medium text-[#8A8A91]" htmlFor={`user-note-${note.id}`}>
                    Your note {index + 1}
                  </label>
                  <textarea
                    id={`user-note-${note.id}`}
                    value={note.text}
                    onChange={(event) => onEditNote(note.id, event.currentTarget.value)}
                    rows={2}
                    className="print-hide min-h-16 min-w-0 flex-1 resize-y rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 py-2 text-[13px] leading-6 text-[#B4B4BC] focus:border-[#ECECEF] focus:outline-none"
                  />
                  <p className="print-only hidden whitespace-pre-wrap text-[13px] leading-6 text-[#B4B4BC]">Note {index + 1}: {note.text}</p>
                  <Button type="button" variant="quiet" className="print-hide self-start px-3" onClick={() => onRemoveNote(note.id)}>Remove</Button>
                </li>
              ))}
            </ul>
            <form onSubmit={addNote} className="print-hide mt-4 border-t border-[#222225] pt-4">
              <label htmlFor="new-brief-note" className="text-[13px] font-medium text-[#ECECEF]">Add a note</label>
              <textarea
                id="new-brief-note"
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.currentTarget.value)}
                rows={2}
                placeholder="Write a note for your own follow-up..."
                className="mt-2 block min-h-16 w-full resize-y rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 py-2 text-[13px] leading-6 text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none"
              />
              <div className="mt-3 flex justify-end">
                <Button type="submit" variant="secondary" disabled={noteDraft.trim().length === 0}>Add note</Button>
              </div>
            </form>
          </section>
        </div>

        <EvidenceInspectorRail
          citations={citations}
          selectedTag={selectedCitationTag}
          onSelectTag={setSelectedCitationTag}
          originalRequest={result.originalRequest}
        />
      </div>
    </div>
  )
}
