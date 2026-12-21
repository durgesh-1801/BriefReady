import { useState, type FormEvent } from 'react'
import type { AnalysisResult } from '../engine/types.ts'
import { validateEvidence } from '../engine/evidenceValidator.ts'
import { Button } from '../components/Button.tsx'
import { PlaceholderPanel } from '../components/PlaceholderPanel.tsx'
import { SectionHeader } from '../components/SectionHeader.tsx'
import type { BriefEntry, EditableBriefDocument, GeneratedBriefDocument } from '../utils/briefDocument.ts'
import type { Classification, Evidence } from '../engine/types.ts'
import type { QuestionPriority } from '../engine/questionGenerator.ts'
import { StatusBadge } from '../components/StatusBadge.tsx'
import {
  checklistCompletionCounts,
  filterChecklistItems,
  type ChecklistStatusFilter,
  type DeliverablesChecklist,
} from '../utils/deliverablesChecklist.ts'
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

interface GeneratedBriefPageProps {
  result: AnalysisResult | null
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
}

function EvidenceReferences({ entry, originalRequest }: { entry: BriefEntry; originalRequest: string }) {
  if (entry.evidence.length === 0) return null
  return (
    <details className="mt-3">
      <summary className="inline-flex min-h-11 w-fit cursor-pointer items-center text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy">
        Source evidence ({entry.evidence.length})
      </summary>
      <ul className="mt-3 space-y-2 border-l-2 border-line-strong pl-3">
        {entry.evidence.map((evidence) => {
          const validation = validateEvidence(evidence, originalRequest)
          return (
            <li key={`${evidence.start}-${evidence.end}-${evidence.sourceReference}`} className="space-y-1">
              <p className={validation.valid ? 'text-xs font-medium text-confirmed' : 'text-xs font-medium text-missing'}>
                {validation.valid ? 'Exact quote validated' : 'Evidence validation failed'}
              </p>
              {validation.valid ? (
                <blockquote className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-soft">{evidence.quote}</blockquote>
              ) : (
                <p className="text-xs text-ink-muted">Stored quote is hidden because it does not validate against the original request.</p>
              )}
              <p className="text-[11px] text-ink-muted">Source {evidence.sourceReference} · UTF-16 offsets {evidence.start}–{evidence.end}</p>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

function GeneratedEntryList({ entries, originalRequest }: { entries: readonly BriefEntry[]; originalRequest: string }) {
  if (entries.length === 0) return null
  return (
    <div className="print-hide mt-4 border-t border-line pt-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">Generated source-backed entries</p>
      <ul className="space-y-3">
        {entries.map((entry) => (
          <li key={entry.id} className="border-l-2 border-line-strong pl-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-[11px] font-semibold uppercase tracking-wide ${entry.status === 'confirmed' ? 'text-confirmed' : entry.status === 'to-be-confirmed' ? 'text-unclear' : 'text-ink-muted'}`}>
                {entry.status === 'confirmed' ? 'Confirmed fact' : entry.status === 'to-be-confirmed' ? 'To be confirmed' : 'Engine context'}
              </span>
              <span className="text-[11px] text-ink-muted">Generated by BriefReady</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-ink-soft">{entry.text}</p>
            <EvidenceReferences entry={entry} originalRequest={originalRequest} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function ChecklistEvidence({ evidence, originalRequest }: { evidence: readonly Evidence[]; originalRequest: string }) {
  if (evidence.length === 0) return <p className="mt-2 text-[11px] text-ink-muted">No source evidence attached.</p>
  return (
    <details className="mt-2">
      <summary className="inline-flex min-h-11 w-fit cursor-pointer items-center text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy">Source evidence ({evidence.length})</summary>
      <ul className="mt-2 space-y-2 pl-3">
        {evidence.map((item) => {
          const validation = validateEvidence(item, originalRequest)
          return (
            <li key={`${item.start}-${item.end}-${item.sourceReference}`}>
              <p className={`text-[11px] font-medium ${validation.valid ? 'text-confirmed' : 'text-missing'}`}>
                {validation.valid ? 'Exact quote validated' : 'Evidence validation failed'}
              </p>
              {validation.valid ? (
                <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 border-line-strong pl-2 text-xs leading-5 text-ink-soft">{item.quote}</blockquote>
              ) : (
                <p className="mt-1 text-xs text-ink-muted">Stored quote is hidden because it does not validate against the original request.</p>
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
    return <p className="mt-2 text-xs text-ink-muted">No source evidence reference is available for this question.</p>
  }

  return (
    <details className="mt-3">
      <summary className="inline-flex min-h-11 w-fit cursor-pointer items-center text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy">Evidence reference ({question.evidenceReferences.length})</summary>
      <ul className="mt-2 space-y-2 border-l-2 border-line-strong pl-3">
        {question.evidenceReferences.map((evidence) => {
          const validation = validateEvidence(evidence, originalRequest)
          return (
            <li key={`${evidence.start}-${evidence.end}-${evidence.sourceReference}`}>
              <p className={`text-[11px] font-medium ${validation.valid ? 'text-confirmed' : 'text-missing'}`}>
                {validation.valid ? 'Exact quote validated' : 'Evidence validation failed'}
              </p>
              {validation.valid ? (
                <blockquote className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-ink-soft">{evidence.quote}</blockquote>
              ) : (
                <p className="mt-1 text-xs text-ink-muted">Stored quote is hidden because it does not validate against the original request.</p>
              )}
              <p className="mt-1 text-[11px] text-ink-muted">Source {evidence.sourceReference} · offsets {evidence.start}–{evidence.end}</p>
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

function ClientQuestionsEditor({
  workspace,
  result,
  onEdit,
  onChangePriority,
  onToggleResolved,
  onAdd,
  onRemove,
  onResetWording,
}: {
  workspace: QuestionWorkspace
  result: AnalysisResult
  onEdit: (questionId: string, wording: string) => void
  onChangePriority: (questionId: string, priority: QuestionPriority) => void
  onToggleResolved: (questionId: string) => void
  onAdd: (wording: string, priority: QuestionPriority) => void
  onRemove: (questionId: string) => void
  onResetWording: (questionId: string) => void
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
    <section className="print-surface print-section rounded-md border border-line bg-paper p-4 sm:p-6" aria-labelledby="client-questions-heading">
      <div className="border-b border-line pb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-navy">Next steps</p>
        <h2 id="client-questions-heading" className="mt-2 text-base font-semibold tracking-[-0.02em] text-ink">Client questions</h2>
        <p className="mt-1 text-sm leading-5 text-ink-muted">Generated questions remain private to this workspace until you choose to use them.</p>
      </div>

      {workspace.items.length === 0 ? (
        <p className="py-5 text-sm text-ink-muted">There are no open questions for this analysis. You can add a private question below if useful.</p>
      ) : (
        <div className="divide-y divide-line">
          {groupQuestionsByPriority(workspace).map(({ priority, questions }) => {
            return (
              <section key={priority} className="py-4 first:pt-4" aria-labelledby={`question-priority-${priority}`}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 id={`question-priority-${priority}`} className="text-sm font-semibold text-ink">{QUESTION_GROUP_LABELS[priority]}</h3>
                  <span className="rounded-md border border-line px-2 py-1 text-xs font-medium tabular-nums text-ink-muted">{questions.length}</span>
                </div>
                <ul className="divide-y divide-line">
                  {questions.map((question) => {
                    const decisionLabel = result.checklistDecisions.find((decision) => decision.key === question.relatedDecisionId)?.label
                    return (
                      <li key={question.id} className={`print-question-item py-4 ${question.resolved ? 'opacity-75' : ''}`}>
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                          <label className="print-hide flex min-h-11 min-w-24 items-center gap-2 pt-2 text-xs font-medium text-ink-soft">
                            <input
                              type="checkbox"
                              checked={question.resolved}
                              onChange={() => onToggleResolved(question.id)}
                              aria-label={`${question.resolved ? 'Reopen' : 'Resolve'} question: ${question.wording}`}
                              className="size-4 accent-[#52695d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
                            />
                            {question.resolved ? 'Resolved' : 'Open'}
                          </label>
                          <span className="print-only hidden min-w-24 pt-2 text-xs font-medium text-ink-soft">{question.resolved ? 'Resolved' : 'Open'}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-ink-muted">{question.origin === 'engine' ? 'Generated by analysis' : 'Added by you'}</span>
                              <div className="flex items-center gap-2">
                                <label htmlFor={`question-priority-${question.id}`} className="sr-only">Priority for question</label>
                                <select
                                  id={`question-priority-${question.id}`}
                                  value={question.priority}
                                  onChange={(event) => onChangePriority(question.id, parseQuestionPriority(event.currentTarget.value))}
                                  className="print-hide min-h-11 rounded-md border border-line bg-paper px-2 text-xs text-ink focus:border-navy focus:outline-none"
                                >
                                  {QUESTION_PRIORITY_ORDER.map((value) => <option key={value} value={value}>{QUESTION_GROUP_LABELS[value]}</option>)}
                                </select>
                                {question.origin === 'user' && <Button type="button" variant="quiet" className="min-h-11 px-2 text-xs" onClick={() => onRemove(question.id)}>Delete</Button>}
                              </div>
                            </div>
                            <label htmlFor={`question-wording-${question.id}`} className="mt-3 block text-xs font-medium text-ink-muted">Question wording</label>
                            <textarea
                              id={`question-wording-${question.id}`}
                              value={question.wording}
                              onChange={(event) => onEdit(question.id, event.currentTarget.value)}
                              rows={2}
                              className={`print-hide mt-1 block min-h-16 w-full resize-y rounded-md border border-line bg-paper px-3 py-2 text-sm leading-6 focus:border-navy focus:outline-none ${question.resolved ? 'text-ink-muted line-through' : 'text-ink-soft'}`}
                            />
                            <p className={`print-only hidden mt-1 whitespace-pre-wrap text-sm leading-6 ${question.resolved ? 'text-ink-muted line-through' : 'text-ink-soft'}`}>{question.wording}</p>
                            {question.origin === 'engine' && (
                              <div className="print-hide mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="text-[11px] text-ink-muted">
                                  {question.wordingEdited ? 'Edited by you · original engine question retained' : 'Original engine wording'}
                                </span>
                                {question.wordingEdited && <button type="button" className="inline-flex min-h-11 items-center text-xs font-medium text-navy underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy" onClick={() => onResetWording(question.id)}>Reset wording</button>}
                              </div>
                            )}
                            <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                              <dt className="font-medium text-ink-muted">Related decision</dt>
                              <dd className="text-ink-soft">{decisionLabel ?? (question.relatedDecisionId ?? 'User-authored question')}</dd>
                              <dt className="font-medium text-ink-muted">Reason for asking</dt>
                              <dd className="leading-5 text-ink-soft">{question.reason}</dd>
                            </dl>
                            <QuestionEvidence question={question} originalRequest={result.originalRequest} />
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      )}

      <form onSubmit={addQuestion} className="print-hide mt-2 border-t border-line pt-4">
        <p className="text-sm font-medium text-ink">Add a private question</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <label htmlFor="new-client-question" className="sr-only">Your question</label>
          <textarea
            id="new-client-question"
            value={questionDraft}
            onChange={(event) => setQuestionDraft(event.currentTarget.value)}
            rows={2}
            placeholder="Write a question for your own planning..."
            className="min-h-16 min-w-0 resize-y rounded-md border border-line-strong bg-paper px-3 py-2 text-sm leading-6 text-ink-soft placeholder:text-ink-muted focus:border-navy focus:outline-none"
          />
          <label htmlFor="new-client-question-priority" className="sr-only">Question priority</label>
          <select
            id="new-client-question-priority"
            value={priorityDraft}
            onChange={(event) => setPriorityDraft(parseQuestionPriority(event.currentTarget.value))}
            className="min-h-11 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink focus:border-navy focus:outline-none"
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
    <section className="print-surface print-section rounded-md border border-line bg-paper p-4 sm:p-6" aria-labelledby="deliverables-checklist-heading">
      <div className="flex flex-col gap-4 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-navy">Project tracking</p>
          <h2 id="deliverables-checklist-heading" className="mt-2 text-base font-semibold tracking-[-0.02em] text-ink">Deliverables checklist</h2>
          <p className="mt-1 text-sm leading-5 text-ink-muted">Completion is your tracking state; it does not change the analysis status.</p>
        </div>
        <p className="text-xs tabular-nums text-ink-soft" aria-live="polite">
          <span className="font-semibold text-confirmed">{counts.completed} completed</span>
          <span className="mx-2 text-line-strong">·</span>
          <span>{counts.outstanding} outstanding</span>
        </p>
      </div>

      <div className="print-hide flex flex-col gap-3 border-b border-line py-4 sm:flex-row sm:items-center sm:justify-between">
        <label htmlFor="checklist-filter" className="text-sm font-medium text-ink">Filter by status</label>
        <select
          id="checklist-filter"
          value={filter}
          onChange={(event) => setFilter(parseChecklistFilter(event.currentTarget.value))}
          className="min-h-10 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink focus:border-navy focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="confirmed">Confirmed</option>
          <option value="unclear">Unclear</option>
          <option value="missing">Missing</option>
        </select>
      </div>

      <ul className="divide-y divide-line">
        {visibleItems.map((item) => (
          <li key={item.id} className="print-checklist-item py-4 first:pt-3 last:pb-3">
            <div className="flex items-start gap-3">
              <label className="print-hide grid size-11 shrink-0 place-items-center">
                <input
                  type="checkbox"
                  checked={item.completed}
                  onChange={() => onToggle(item.id)}
                  aria-label={`${item.completed ? 'Mark' : 'Mark'} ${item.description} ${item.completed ? 'incomplete' : 'complete'}`}
                  className="size-4 accent-[#52695d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
                />
              </label>
              <span className="print-only hidden min-w-20 text-xs font-medium text-ink-muted">{item.completed ? '[x] Complete' : '[ ] Outstanding'}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  {item.origin === 'user' ? (
                    <>
                    <input
                      aria-label="User-authored checklist item description"
                      value={item.description}
                      onChange={(event) => onEdit(item.id, event.currentTarget.value)}
                      className="print-hide min-h-9 min-w-0 flex-1 border-b border-line bg-transparent px-0 py-1 text-sm font-medium text-ink focus:border-navy focus:outline-none"
                    />
                    <span className="print-only hidden min-w-0 flex-1 text-sm font-medium text-ink">{item.description}</span>
                    </>
                  ) : (
                    <span className={`min-w-0 text-sm font-medium leading-6 ${item.completed ? 'text-ink-muted line-through' : 'text-ink'}`}>{item.description}</span>
                  )}
                  <span className="flex shrink-0 items-center gap-2">
                    <StatusBadge status={item.status} />
                    <span className="text-[10px] text-ink-muted">{item.statusSource === 'engine' ? 'Analysis' : 'Set by you'}</span>
                  </span>
                </div>
                {item.origin === 'user' && (
                  <div className="mt-2 flex justify-end">
                    <Button type="button" variant="quiet" className="print-hide min-h-11 px-2 text-xs" onClick={() => onRemove(item.id)}>Remove item</Button>
                  </div>
                )}
                <ChecklistEvidence evidence={item.evidence} originalRequest={originalRequest} />
                <label className="print-hide mt-3 block text-[11px] font-medium text-ink-muted" htmlFor={`checklist-note-${item.id}`}>Note</label>
                <textarea
                  id={`checklist-note-${item.id}`}
                  value={item.note}
                  onChange={(event) => onEditNote(item.id, event.currentTarget.value)}
                  rows={1}
                  placeholder="Add a note..."
                    className="print-hide mt-1 block min-h-11 w-full resize-y rounded-md border border-line bg-paper px-2.5 py-1.5 text-xs leading-5 text-ink-soft placeholder:text-ink-muted focus:border-navy focus:outline-none"
                />
                {item.note && <p className="print-only hidden mt-2 whitespace-pre-wrap text-xs leading-5 text-ink-soft">Note: {item.note}</p>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {visibleItems.length === 0 && <p className="py-5 text-sm text-ink-muted">No checklist items match this status.</p>}

      <form onSubmit={addItem} className="print-hide mt-3 border-t border-line pt-4">
        <p className="text-sm font-medium text-ink">Add your own checklist item</p>
        <p className="mt-1 text-xs leading-5 text-ink-muted">User-added items are separate from analysis requirements and have no source evidence.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <label className="sr-only" htmlFor="new-checklist-item">Checklist item description</label>
          <input
            id="new-checklist-item"
            value={descriptionDraft}
            onChange={(event) => setDescriptionDraft(event.currentTarget.value)}
            placeholder="Describe a follow-up item..."
            className="min-h-10 min-w-0 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink placeholder:text-ink-muted focus:border-navy focus:outline-none"
          />
          <label className="sr-only" htmlFor="new-checklist-status">User-assigned status</label>
          <select
            id="new-checklist-status"
            value={statusDraft}
          onChange={(event) => setStatusDraft(parseChecklistStatus(event.currentTarget.value))}
            className="min-h-10 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink focus:border-navy focus:outline-none"
          >
            <option value="confirmed">Confirmed</option>
            <option value="unclear">Unclear</option>
            <option value="missing">Missing</option>
          </select>
          <Button type="submit" variant="secondary" disabled={descriptionDraft.trim().length === 0}>Add item</Button>
        </div>
        <p className="mt-2 text-[11px] text-ink-muted">The selected status is user-assigned and does not change engine classifications.</p>
      </form>
    </section>
  )
}

export function GeneratedBriefPage({
  result,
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
}: GeneratedBriefPageProps) {
  const [noteDraft, setNoteDraft] = useState('')
  const [exportFeedback, setExportFeedback] = useState<ExportFeedback | null>(null)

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

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Project document"
        title="Generated brief"
        description="Edit the working document while keeping engine-generated facts and their source evidence visible."
      />

      {!result || !generated || !editable || !checklist || !questionWorkspace ? (
        <PlaceholderPanel
          label="Brief editor"
          heading="No analysis to build a brief from yet"
          description="Run an analysis first. The brief uses confirmed requirements as facts and marks unresolved decisions to be confirmed."
        />
      ) : (
        <div className="space-y-5">
          <p className="print-hide rounded-md border-l-2 border-navy bg-paper-muted px-3 py-2 text-xs leading-5 text-ink-soft">
            Edits stay in this browser session and are not saved automatically. Export the workspace before leaving.
          </p>
          <p className="print-hide text-xs leading-5 text-ink-muted">
            Engine-generated entries are labeled and retain source references. Text changed here is marked as edited by you; it does not change the analysis result.
          </p>

          <section className="print-hide rounded-md border border-line bg-paper p-4 sm:p-5" aria-labelledby="export-workspace-heading">
            <div className="flex flex-col gap-3 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">Workspace actions</p>
                <h2 id="export-workspace-heading" className="mt-1 text-sm font-semibold text-ink">Copy, download or print</h2>
              </div>
              <Button type="button" variant="secondary" disabled={!hasEdits} onClick={onReset}>Reset brief edits</Button>
            </div>
            <p className="mt-2 text-xs leading-5 text-ink-muted">Reset restores the generated title and brief section text, and removes working notes. Checklist and client question edits are kept.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="quiet" className="border border-line px-3" onClick={() => void copyContent('Project brief', (input) => formatProjectBriefMarkdown(input.brief, input.result.originalRequest))}>Copy brief</Button>
              <Button type="button" variant="quiet" className="border border-line px-3" onClick={() => void copyContent('Deliverables checklist', (input) => formatChecklistMarkdown(input.checklist, input.result.originalRequest))}>Copy checklist</Button>
              <Button type="button" variant="quiet" className="border border-line px-3" onClick={() => void copyContent('Client questions', formatQuestionsMarkdown)}>Copy questions</Button>
              <Button type="button" variant="primary" onClick={() => void copyContent('Workspace content', formatAllWorkspaceMarkdown)}>Copy all</Button>
              <Button type="button" variant="secondary" onClick={downloadCurrentMarkdown}>Download .md</Button>
              <Button type="button" variant="secondary" onClick={printCurrentWorkspace}>Print / Save PDF</Button>
            </div>
            {exportFeedback && (
              <p
                className={`mt-3 text-sm ${exportFeedback.kind === 'error' ? 'text-missing' : exportFeedback.kind === 'success' ? 'text-confirmed' : 'text-ink-muted'}`}
                role={exportFeedback.kind === 'error' ? 'alert' : 'status'}
                aria-live={exportFeedback.kind === 'error' ? 'assertive' : 'polite'}
              >
                {exportFeedback.message}
              </p>
            )}
          </section>

          <article className="print-document overflow-hidden rounded-md border border-line bg-paper" aria-label="Editable project brief">
            <header className="border-b border-line bg-canvas px-4 py-4 sm:px-6">
              <label htmlFor="brief-title" className="print-hide text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">Document title</label>
              <input
                id="brief-title"
                value={editable.title}
                onChange={(event) => onTitleEdit(event.currentTarget.value)}
                className="print-hide mt-2 block w-full border-0 bg-transparent p-0 text-xl font-semibold tracking-[-0.025em] text-ink focus:outline-none focus:ring-2 focus:ring-navy sm:text-2xl"
              />
              <h1 className="print-only hidden mt-2 text-2xl font-semibold tracking-[-0.025em] text-ink">{editable.title}</h1>
              {editable.titleEdited && <span className="mt-2 inline-block text-[11px] font-medium text-navy">Edited by you</span>}
              <p className="mt-2 text-xs text-ink-muted">Generated from the current analysis · {result.projectType.replaceAll('-', ' ')}</p>
            </header>

            <div className="divide-y divide-line px-4 sm:px-6">
              {editable.sections.map((section) => (
                <section key={section.id} className="print-section py-5 first:pt-5">
                  <div className="print-hide flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor={`brief-heading-${section.id}`} className="print-hide text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">Section heading</label>
                    <span className={`text-[11px] font-medium ${section.isEdited ? 'text-navy' : 'text-ink-muted'}`}>
                      {section.isEdited ? 'Edited by you' : 'Engine generated'}
                    </span>
                  </div>
                  <input
                    id={`brief-heading-${section.id}`}
                    value={section.heading}
                    onChange={(event) => onSectionEdit(section.id, { heading: event.currentTarget.value })}
                    className="print-hide mt-2 block min-h-10 w-full border-b border-line bg-transparent px-0 py-2 text-base font-semibold tracking-[-0.02em] text-ink focus:border-navy focus:outline-none"
                  />
                  <h2 className="print-only print-section-heading hidden text-lg font-semibold text-ink">{section.heading}</h2>
                  <label htmlFor={`brief-content-${section.id}`} className="print-hide mt-4 block text-xs font-medium text-ink-muted">Brief text</label>
                  <textarea
                    id={`brief-content-${section.id}`}
                    value={section.content}
                    onChange={(event) => onSectionEdit(section.id, { content: event.currentTarget.value })}
                    rows={Math.min(8, Math.max(2, section.content.split('\n').length + 1))}
                    className="print-hide mt-2 block min-h-20 w-full resize-y rounded-md border border-line bg-paper px-3 py-2.5 text-sm leading-6 text-ink-soft focus:border-navy focus:outline-none"
                  />
                  <p className="print-only hidden mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-ink-soft">{section.content}</p>
                  {section.isEdited && (
                    <p className="mt-2 text-xs leading-5 text-navy">This section contains user-authored edits. The generated source-backed entries below remain unchanged.</p>
                  )}
                  <GeneratedEntryList entries={section.entries} originalRequest={result.originalRequest} />
                </section>
              ))}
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
            onEdit={onEditQuestion}
            onChangePriority={onChangeQuestionPriority}
            onToggleResolved={onToggleQuestionResolved}
            onAdd={onAddQuestion}
            onRemove={onRemoveQuestion}
            onResetWording={onResetQuestionWording}
          />

          <section className="print-surface print-section rounded-md border border-line bg-paper p-4 sm:p-6" aria-labelledby="user-notes-heading">
            <div className="border-b border-line pb-4">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-navy">User-authored</p>
              <h2 id="user-notes-heading" className="mt-2 text-base font-semibold tracking-[-0.02em] text-ink">Working notes</h2>
              <p className="mt-1 text-sm leading-5 text-ink-muted">Notes are kept separate from analysis findings and have no source evidence.</p>
            </div>
            <ul className="divide-y divide-line">
              {editable.userNotes.map((note, index) => (
                <li key={note.id} className="print-section flex flex-col gap-3 py-4 sm:flex-row sm:items-start">
                  <label className="print-hide min-w-28 pt-2 text-xs font-medium text-ink-muted" htmlFor={`user-note-${note.id}`}>Your note {index + 1}</label>
                  <textarea
                    id={`user-note-${note.id}`}
                    value={note.text}
                    onChange={(event) => onEditNote(note.id, event.currentTarget.value)}
                    rows={2}
                    className="print-hide min-h-16 min-w-0 flex-1 resize-y rounded-md border border-line bg-paper px-3 py-2 text-sm leading-6 text-ink-soft focus:border-navy focus:outline-none"
                  />
                  <p className="print-only hidden whitespace-pre-wrap text-sm leading-6 text-ink-soft">Note {index + 1}: {note.text}</p>
                  <Button type="button" variant="quiet" className="print-hide self-start px-3" onClick={() => onRemoveNote(note.id)}>Remove</Button>
                </li>
              ))}
            </ul>
            <form onSubmit={addNote} className="print-hide mt-4 border-t border-line pt-4">
              <label htmlFor="new-brief-note" className="text-sm font-medium text-ink">Add a note</label>
              <textarea
                id="new-brief-note"
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.currentTarget.value)}
                rows={2}
                placeholder="Write a note for your own follow-up..."
                className="mt-2 block min-h-16 w-full resize-y rounded-md border border-line-strong bg-paper px-3 py-2 text-sm leading-6 text-ink-soft placeholder:text-ink-muted focus:border-navy focus:outline-none"
              />
              <div className="mt-3 flex justify-end">
                <Button type="submit" variant="secondary" disabled={noteDraft.trim().length === 0}>Add note</Button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
