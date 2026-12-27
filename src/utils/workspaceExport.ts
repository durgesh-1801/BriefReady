import type { AnalysisResult, Evidence } from '../engine/types.ts'
import { validateEvidence } from '../engine/evidenceValidator.ts'
import type { EditableBriefDocument } from './briefDocument.ts'
import type { DeliverablesChecklist } from './deliverablesChecklist.ts'
import { formatReadableTimestamp } from './formatTimestamp.ts'
import { QUESTION_PRIORITY_ORDER, type QuestionWorkspace } from './questionWorkspace.ts'

export interface WorkspaceExportInput {
  result: AnalysisResult
  brief: EditableBriefDocument
  checklist: DeliverablesChecklist
  questions: QuestionWorkspace
}

export type CopyFallback = (text: string) => boolean | Promise<boolean>

export interface ClipboardWriter {
  writeText: (text: string) => Promise<void>
}

export type CopyOutcome =
  | { copied: true; method: 'clipboard' | 'fallback' }
  | { copied: false; message: string }

export interface DownloadPort {
  save: (filename: string, blob: Blob) => void
}

export function formatProjectBriefMarkdown(brief: EditableBriefDocument, originalRequest: string): string {
  const sections = brief.sections.map((section) => {
    const sourceEntries = section.entries.flatMap((entry) => {
      if (entry.evidence.length === 0) return []
      return [
        `### ${entry.status === 'confirmed' ? 'Confirmed source detail' : 'Unresolved source detail'}`,
        entry.text,
        ...formatEvidence(entry.evidence, originalRequest),
      ]
    })
    return [`## ${section.heading}`, section.content, ...sourceEntries].filter(Boolean).join('\n\n')
  })
  const notes = brief.userNotes.length > 0
    ? ['## User-authored notes', ...brief.userNotes.map((note) => `- ${note.text}`)]
    : []
  return [`# ${brief.title}`, ...sections, ...notes].join('\n\n')
}

export function formatChecklistMarkdown(checklist: DeliverablesChecklist, originalRequest: string): string {
  const lines = ['# Deliverables checklist']
  for (const item of checklist.items) {
    const completion = item.completed ? 'x' : ' '
    const source = item.origin === 'analysis' ? 'Analysis' : 'User-added'
    lines.push(`- [${completion}] [${item.status.toLocaleUpperCase('en-US')}] ${item.description} (${source})`)
    if (item.note) lines.push(`  - Note: ${item.note}`)
    if (item.evidence.length > 0) lines.push(...formatEvidence(item.evidence, originalRequest).map((line) => `  ${line}`))
  }
  return lines.join('\n')
}

export function formatQuestionsMarkdown(input: WorkspaceExportInput): string {
  const lines = ['# Client questions']
  const decisionLabels = new Map(input.result.checklistDecisions.map((decision) => [decision.key, decision.label]))
  const clarificationByQuestionId = new Map(
    input.result.clarifications.map((entry) => [entry.questionId, entry]),
  )
  for (const priority of QUESTION_PRIORITY_ORDER) {
    const questions = input.questions.items.filter((question) => question.priority === priority)
    if (questions.length === 0) continue
    const label = priority === 'nice-to-have' ? 'Nice to have' : priority[0]?.toUpperCase() + priority.slice(1)
    lines.push(`## ${label}`)
    for (const question of questions) {
      const normalizedQuestionId = question.origin === 'engine'
        ? question.id.replace(/^engine-/u, '')
        : question.id
      const clarification = clarificationByQuestionId.get(normalizedQuestionId)
      lines.push(`- [${question.resolved ? 'x' : ' '}] ${question.wording}`)
      lines.push(`  - ${question.origin === 'engine' ? 'Generated question' : 'User-authored question'}`)
      const decision = question.relatedDecisionId
        ? decisionLabels.get(question.relatedDecisionId) ?? question.relatedDecisionId
        : 'User-authored question'
      lines.push(`  - Related decision: ${decision}`)
      lines.push(`  - Reason: ${question.reason}`)
      if (question.wordingEdited && question.originalQuestion) lines.push(`  - Original generated wording: ${question.originalQuestion}`)
      if (question.evidenceReferences.length > 0) {
        lines.push(...formatEvidence(question.evidenceReferences, input.result.originalRequest).map((line) => `  ${line}`))
      } else {
        lines.push('  - No source evidence reference is available.')
      }
      if (clarification) {
        lines.push(`  - Client clarification (separate provenance — NOT an original request quote): ${clarification.answer}`)
        lines.push(`  - Recorded by: ${clarification.author} (${formatReadableTimestamp(clarification.timestamp)})`)
      }
    }
  }
  return lines.join('\n')
}

export function formatAllWorkspaceMarkdown(input: WorkspaceExportInput): string {
  const sections = [
    `# BriefReady workspace — ${input.brief.title}`,
    `Project type: ${input.result.projectType.replaceAll('-', ' ')}${input.result.detectedProjectType !== input.result.projectType ? ` (overridden; auto-detected: ${input.result.detectedProjectType.replaceAll('-', ' ')})` : ''}`,
    `Initial request readiness: ${input.result.readiness.percentage}% (${input.result.readiness.addressedDecisions} of ${input.result.readiness.applicableDecisions} applicable decisions addressed clearly)`,
  ]
  if (input.result.clarifications.length > 0) {
    sections.push(
      `Readiness after clarifications: ${input.result.clarificationReadiness.percentage}% (${input.result.clarificationReadiness.addressedDecisions} of ${input.result.clarificationReadiness.applicableDecisions} addressed or clarified — separate from original request quotes)`,
    )
  }
  if (input.result.contextWarnings.length > 0) {
    sections.push(
      ['## Context warnings (review required)', ...input.result.contextWarnings.map((w) => `- ${w}`)].join('\n'),
    )
  }
  sections.push(
    formatProjectBriefMarkdown(input.brief, input.result.originalRequest),
    formatChecklistMarkdown(input.checklist, input.result.originalRequest),
    formatQuestionsMarkdown(input),
  )
  if (input.result.impliedDependencies.length > 0) {
    sections.push(
      [
        '## Implied dependencies (review aid — not stated in original request)',
        ...input.result.impliedDependencies.map((dep) =>
          `- **${dep.dependency}** — triggered by confirmed term “${dep.triggerLabel}”. ${dep.reason}`,
        ),
      ].join('\n'),
    )
  }
  sections.push(
    '## Original client request',
    fenceSource(input.result.originalRequest),
  )
  return sections.join('\n\n')
}

export function safeMarkdownFilename(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 80)
    .replace(/-+$/gu, '')
  const safeBase = base || 'briefready-project-brief'
  const windowsReservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:-|$)/u.test(safeBase)
  return `${windowsReservedName ? 'brief-' : ''}${safeBase}.md`
}

export async function copyTextWithFallback(
  text: string,
  clipboard: ClipboardWriter | undefined,
  fallback: CopyFallback,
): Promise<CopyOutcome> {
  if (clipboard) {
    try {
      await clipboard.writeText(text)
      return { copied: true, method: 'clipboard' }
    } catch {
      // Continue to the legacy browser fallback when the Clipboard API is unavailable or denied.
    }
  }
  try {
    if (await fallback(text)) return { copied: true, method: 'fallback' }
  } catch {
    // A fallback failure is reported below without leaking browser implementation details.
  }
  return { copied: false, message: 'Copy was not available. Check browser clipboard permissions and try again.' }
}

export async function copyToSystemClipboard(text: string): Promise<CopyOutcome> {
  let clipboard: ClipboardWriter | undefined
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard) clipboard = navigator.clipboard
  } catch {
    clipboard = undefined
  }
  return copyTextWithFallback(text, clipboard, copyWithDocumentFallback)
}

export function copyWithDocumentFallback(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false
  const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.setAttribute('aria-hidden', 'true')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  document.body.append(textarea)
  textarea.select()
  try {
    return document.execCommand('copy')
  } finally {
    textarea.remove()
    activeElement?.focus()
  }
}

export function downloadMarkdownFile(
  markdown: string,
  title: string,
  downloadPort: DownloadPort = browserDownloadPortImpl,
): string {
  const filename = safeMarkdownFilename(title)
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
  downloadPort.save(filename, blob)
  return filename
}

export function requestBrowserPrint(print: () => void = () => window.print()): boolean {
  try {
    print()
    return true
  } catch {
    return false
  }
}

const browserDownloadPortImpl: DownloadPort = {
  save(filename, blob) {
    const objectUrl = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = objectUrl
    anchor.download = filename
    anchor.style.display = 'none'
    document.body.append(anchor)
    try {
      anchor.click()
    } finally {
      anchor.remove()
      URL.revokeObjectURL(objectUrl)
    }
  },
}

function formatEvidence(evidenceItems: readonly Evidence[], originalRequest: string): string[] {
  return evidenceItems.flatMap((evidence) => {
    if (!validateEvidence(evidence, originalRequest).valid) return []
    return [`  - Source quote: ${fenceSource(evidence.quote)}`, `  - Source ${evidence.sourceReference} at offsets ${evidence.start}–${evidence.end}`]
  })
}

function fenceSource(text: string): string {
  const longestRun = Math.max(0, ...[...text.matchAll(/`+/gu)].map((match) => match[0].length))
  const fence = '`'.repeat(Math.max(3, longestRun + 1))
  return `${fence}\n${text}\n${fence}`
}
