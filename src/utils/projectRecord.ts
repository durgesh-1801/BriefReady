import { computeClarificationReadiness, normalizeClarifications } from '../engine/analyzeRequest.ts'
import { validateEvidence, validateRequirementEvidence } from '../engine/evidenceValidator.ts'
import type {
  AnalysisContext,
  AnalysisResult,
  ClientClarification,
  Evidence,
  EvidencedRequirement,
  MissingRequirement,
  Requirement,
} from '../engine/types.ts'
import type { ProjectType } from '../engine/checklists.ts'
import type { BriefEntry, EditableBriefDocument, GeneratedBriefDocument } from './briefDocument.ts'
import type { DeliverablesChecklist } from './deliverablesChecklist.ts'
import type { QuestionWorkspace } from './questionWorkspace.ts'
import { MAX_REQUEST_LENGTH } from './analysisRunner.ts'

export const PROJECT_SCHEMA_VERSION = 1 as const
export const MAX_PROJECT_NAME_LENGTH = 120
export const MAX_BRIEF_TITLE_LENGTH = 200
export const MAX_BRIEF_HEADING_LENGTH = 200
export const MAX_BRIEF_CONTENT_LENGTH = 20_000
export const MAX_BRIEF_NOTE_LENGTH = 5_000
export const MAX_BRIEF_ENTRY_TEXT_LENGTH = 5_000
export const MAX_BRIEF_SECTIONS = 25
export const MAX_BRIEF_NOTES = 200
export const MAX_CHECKLIST_ITEMS = 300
export const MAX_CHECKLIST_DESCRIPTION_LENGTH = 500
export const MAX_CHECKLIST_NOTE_LENGTH = 2_000
export const MAX_QUESTION_ITEMS = 300
export const MAX_QUESTION_TEXT_LENGTH = 2_000

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/u
const VALID_CANDIDATE_CATEGORIES = new Set([
  'deliverable',
  'feature',
  'quantity',
  'timeline',
  'platform',
  'responsibility',
])
const VALID_ISSUE_SOURCES = new Set([
  'candidate',
  'vague-term',
  'checklist-decision',
  'contradiction',
  'requirement',
])

export type ProjectStorageMode = 'local-guest' | 'cloud'

export interface ProjectRecord {
  schemaVersion: typeof PROJECT_SCHEMA_VERSION
  id: string
  name: string
  storageMode: ProjectStorageMode
  /** Informational owner reference only; NEVER trusted for authorization client-side. */
  ownerId: string | null
  createdAt: string
  updatedAt: string
  revision: number
  originalRequest: string
  draftRequest: string
  analysisContext: AnalysisContext
  analysisResult: AnalysisResult | null
  generatedBrief: GeneratedBriefDocument | null
  editableBrief: EditableBriefDocument | null
  checklist: DeliverablesChecklist | null
  questionWorkspace: QuestionWorkspace | null
  clarifications: ClientClarification[]
  quarantinedEvidenceCount: number
}

export interface ProjectSummary {
  id: string
  name: string
  storageMode: ProjectStorageMode
  createdAt: string
  updatedAt: string
  revision: number
  hasAnalysis: boolean
  projectType: ProjectType | null
  readinessPercentage: number | null
  clarificationReadinessPercentage: number | null
  clarificationCount: number
  analysisStale: boolean
  quarantinedEvidenceCount: number
}

export type HydrateProjectResult =
  | { ok: true; record: ProjectRecord; migrated: boolean; warnings: string[] }
  | { ok: false; code: 'corrupted-record' | 'unsupported-schema'; message: string }

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const VALID_PROJECT_TYPES = new Set<ProjectType>([
  'website',
  'mobile-application',
  'web-application',
  'general-software',
  'unknown',
])
const VALID_DOMAINS = new Set(['general', 'ecommerce', 'saas', 'portfolio', 'event'])
const VALID_CURRENCIES = new Set(['INR', 'USD', 'GBP', 'EUR'])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export function generateProjectId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  // Safe fallback for environments lacking randomUUID using CSPRNG when available.
  const bytes = new Uint8Array(16)
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    throw new Error('Secure random UUID generation is unavailable in this environment.')
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function isValidProjectId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

export function validateProjectName(raw: string): { valid: true; name: string } | { valid: false; message: string } {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return { valid: false, message: 'Enter a project name.' }
  }
  if (trimmed.length > MAX_PROJECT_NAME_LENGTH) {
    return { valid: false, message: `Project name must be ${MAX_PROJECT_NAME_LENGTH} characters or fewer.` }
  }
  return { valid: true, name: trimmed }
}

export function deriveDefaultProjectName(request: string, projectType?: ProjectType): string {
  const maxDefaultNameLength = 60
  const firstLine = request
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !/^(?:from|to|cc|subject):/iu.test(line))
  if (firstLine) {
    const normalized = firstLine.replace(/\s+/gu, ' ')
    let cleaned: string
    if (normalized.length <= maxDefaultNameLength) {
      cleaned = normalized
    } else {
      const slice = normalized.slice(0, maxDefaultNameLength)
      if (normalized[maxDefaultNameLength] === ' ') {
        cleaned = slice.trimEnd()
      } else {
        const lastSpace = slice.lastIndexOf(' ')
        cleaned = (lastSpace >= 4 ? slice.slice(0, lastSpace) : slice).trimEnd()
      }
      cleaned = cleaned.replace(/[,;:\s]+$/u, '')
    }
    if (cleaned.length >= 4) return cleaned
  }
  if (projectType && projectType !== 'unknown') {
    const label = projectType.replaceAll('-', ' ')
    return `${label[0]?.toUpperCase() ?? ''}${label.slice(1)} brief`
  }
  return 'Untitled project'
}

export function createProjectRecord(input: {
  id?: string
  name: string
  draftRequest?: string
  analysisContext?: AnalysisContext
  now?: string
}): ProjectRecord {
  const timestamp = input.now ?? new Date().toISOString()
  const nameCheck = validateProjectName(input.name)
  const name = nameCheck.valid ? nameCheck.name : 'Untitled project'
  const draftRequest = (input.draftRequest ?? '').slice(0, MAX_REQUEST_LENGTH)
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: input.id && isValidProjectId(input.id) ? input.id : generateProjectId(),
    name,
    storageMode: 'local-guest',
    ownerId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    revision: 1,
    originalRequest: '',
    draftRequest,
    analysisContext: sanitizeContext(input.analysisContext),
    analysisResult: null,
    generatedBrief: null,
    editableBrief: null,
    checklist: null,
    questionWorkspace: null,
    clarifications: [],
    quarantinedEvidenceCount: 0,
  }
}

export function summarizeProjectRecord(record: ProjectRecord): ProjectSummary {
  const hasAnalysis = record.analysisResult !== null
  const analysisStale = hasAnalysis && (
    record.draftRequest !== record.analysisResult!.originalRequest ||
    !contextsEqual(record.analysisContext, record.analysisResult!.analysisContext)
  )
  return {
    id: record.id,
    name: record.name,
    storageMode: record.storageMode,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
    hasAnalysis,
    projectType: record.analysisResult?.projectType ?? null,
    readinessPercentage: record.analysisResult?.readiness.percentage ?? null,
    clarificationReadinessPercentage: record.analysisResult?.clarificationReadiness.percentage ?? null,
    clarificationCount: record.clarifications.length,
    analysisStale,
    quarantinedEvidenceCount: record.quarantinedEvidenceCount,
  }
}

/**
 * Strips prototype-pollution keys and clones JSON-safe values before hydration.
 */
function stripUnsafeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUnsafeKeys)
  if (typeof value === 'object' && value !== null) {
    const clean: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue
      clean[key] = stripUnsafeKeys(entry)
    }
    return clean
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_TIMESTAMP_PATTERN.test(value.trim()) &&
    Number.isFinite(Date.parse(value.trim()))
  )
}

function contextsEqual(left: AnalysisContext, right: AnalysisContext): boolean {
  return (
    left.projectTypeOverride === right.projectTypeOverride &&
    (left.domainProfile ?? 'general') === (right.domainProfile ?? 'general') &&
    left.currencyHint === right.currencyHint
  )
}

function sanitizeContext(value: unknown): AnalysisContext {
  if (!isRecord(value)) return {}
  const next: AnalysisContext = {}
  if (typeof value.projectTypeOverride === 'string' && VALID_PROJECT_TYPES.has(value.projectTypeOverride as ProjectType)) {
    next.projectTypeOverride = value.projectTypeOverride as ProjectType
  }
  if (typeof value.domainProfile === 'string' && VALID_DOMAINS.has(value.domainProfile)) {
    next.domainProfile = value.domainProfile as AnalysisContext['domainProfile']
  }
  if (typeof value.currencyHint === 'string' && VALID_CURRENCIES.has(value.currencyHint)) {
    next.currencyHint = value.currencyHint as AnalysisContext['currencyHint']
  }
  return next
}

function filterValidEvidenceList(
  rawList: unknown,
  originalRequest: string,
  quarantine: { count: number },
): Evidence[] {
  if (!Array.isArray(rawList)) return []
  const valid: Evidence[] = []
  for (const item of rawList) {
    if (
      isRecord(item) &&
      typeof item.quote === 'string' &&
      typeof item.start === 'number' &&
      typeof item.end === 'number' &&
      typeof item.sourceReference === 'string' &&
      validateEvidence(item as unknown as Evidence, originalRequest).valid
    ) {
      valid.push({
        quote: item.quote,
        start: item.start,
        end: item.end,
        sourceReference: item.sourceReference,
      })
    } else {
      quarantine.count += 1
    }
  }
  return valid
}

function sanitizeAnalysisResult(
  rawResult: unknown,
  warnings: string[],
  quarantine: { count: number },
): AnalysisResult | null {
  if (rawResult === null || rawResult === undefined) return null
  if (!isRecord(rawResult) || typeof rawResult.originalRequest !== 'string') {
    warnings.push('Stored analysis result was malformed and was discarded.')
    quarantine.count += 1
    return null
  }

  const originalRequest = rawResult.originalRequest.slice(0, MAX_REQUEST_LENGTH)
  if (!Array.isArray(rawResult.checklistDecisions) || !Array.isArray(rawResult.questions)) {
    warnings.push('Stored analysis result missed required decision lists and was discarded.')
    quarantine.count += 1
    return null
  }

  const confirmedRequirements: EvidencedRequirement[] = []
  const unclearRequirements: EvidencedRequirement[] = []
  const missingDecisions: MissingRequirement[] = []

  const sanitizeEvidencedList = (rawList: unknown, target: EvidencedRequirement[]) => {
    if (!Array.isArray(rawList)) return
    for (const item of rawList) {
      if (validateRequirementEvidence(item, originalRequest).valid) {
        const req = item as EvidencedRequirement
        if (req.classification === 'confirmed' || req.classification === 'unclear') {
          target.push({ ...req, validation: 'valid' })
        }
      } else {
        quarantine.count += 1
      }
    }
  }

  sanitizeEvidencedList(rawResult.confirmedRequirements, confirmedRequirements)
  sanitizeEvidencedList(rawResult.unclearRequirements, unclearRequirements)

  if (Array.isArray(rawResult.missingDecisions)) {
    for (const item of rawResult.missingDecisions) {
      if (validateRequirementEvidence(item, originalRequest).valid) {
        const req = item as MissingRequirement
        if (req.classification === 'missing') {
          missingDecisions.push(req)
        }
      } else {
        quarantine.count += 1
      }
    }
  }

  const requirements: Requirement[] = [
    ...confirmedRequirements,
    ...unclearRequirements,
    ...missingDecisions,
  ]

  const checklistDecisions = rawResult.checklistDecisions.filter((decision) => {
    if (!isRecord(decision) || typeof decision.key !== 'string' || typeof decision.label !== 'string') {
      quarantine.count += 1
      return false
    }
    if (decision.status === 'missing') {
      return Array.isArray(decision.evidence) && decision.evidence.length === 0
    }
    if (
      decision.status === 'addressed-clearly' ||
      decision.status === 'mentioned-but-unclear' ||
      decision.status === 'potentially-conflicting'
    ) {
      const validEvidence = filterValidEvidenceList(decision.evidence, originalRequest, quarantine)
      const minimumRequired = decision.status === 'potentially-conflicting' ? 2 : 1
      if (validEvidence.length < minimumRequired) {
        quarantine.count += 1
        return false
      }
      decision.evidence = validEvidence
      return true
    }
    quarantine.count += 1
    return false
  }) as AnalysisResult['checklistDecisions']

  const questions = rawResult.questions.filter((q) => {
    if (!isRecord(q) || typeof q.id !== 'string' || typeof q.question !== 'string' || typeof q.relatedDecisionId !== 'string') {
      quarantine.count += 1
      return false
    }
    q.evidenceReferences = filterValidEvidenceList(q.evidenceReferences, originalRequest, quarantine)
    return true
  }) as AnalysisResult['questions']

  const contradictions = Array.isArray(rawResult.contradictions)
    ? rawResult.contradictions.filter((c) => {
        if (!isRecord(c) || !isRecord(c.first) || !isRecord(c.second)) {
          quarantine.count += 1
          return false
        }
        const firstValid = isRecord(c.first.evidence) && validateEvidence(c.first.evidence as unknown as Evidence, originalRequest).valid
        const secondValid = isRecord(c.second.evidence) && validateEvidence(c.second.evidence as unknown as Evidence, originalRequest).valid
        if (!firstValid || !secondValid) {
          quarantine.count += 1
          return false
        }
        return true
      }) as AnalysisResult['contradictions']
    : []

  const impliedDependencies = Array.isArray(rawResult.impliedDependencies)
    ? rawResult.impliedDependencies.filter((dep) => {
        if (!isRecord(dep) || dep.reviewAidOnly !== true || !isRecord(dep.sourceEvidence)) {
          quarantine.count += 1
          return false
        }
        if (!validateEvidence(dep.sourceEvidence as unknown as Evidence, originalRequest).valid) {
          quarantine.count += 1
          return false
        }
        return true
      }) as AnalysisResult['impliedDependencies']
    : []

  const projectType: ProjectType =
    typeof rawResult.projectType === 'string' && VALID_PROJECT_TYPES.has(rawResult.projectType as ProjectType)
      ? (rawResult.projectType as ProjectType)
      : 'unknown'
  const detectedProjectType: ProjectType =
    typeof rawResult.detectedProjectType === 'string' && VALID_PROJECT_TYPES.has(rawResult.detectedProjectType as ProjectType)
      ? (rawResult.detectedProjectType as ProjectType)
      : projectType

  const clarifications = normalizeClarifications(
    Array.isArray(rawResult.clarifications) ? (rawResult.clarifications as ClientClarification[]) : [],
    questions,
  )

  const addressedDecisions = checklistDecisions.filter((d) => d.status === 'addressed-clearly').length
  const applicableDecisions = checklistDecisions.length
  const readiness = {
    addressedDecisions,
    applicableDecisions,
    percentage: applicableDecisions === 0 ? 0 : Math.round((addressedDecisions / applicableDecisions) * 100),
  }
  const clarificationReadiness = computeClarificationReadiness(checklistDecisions, clarifications)

  const segments = Array.isArray(rawResult.segments)
    ? rawResult.segments.filter((seg): seg is AnalysisResult['segments'][number] => {
        if (
          !isRecord(seg) ||
          typeof seg.id !== 'string' ||
          typeof seg.text !== 'string' ||
          typeof seg.start !== 'number' ||
          typeof seg.end !== 'number' ||
          typeof seg.index !== 'number' ||
          !Number.isInteger(seg.start) ||
          !Number.isInteger(seg.end) ||
          !Number.isInteger(seg.index) ||
          seg.start < 0 ||
          seg.end <= seg.start ||
          seg.end > originalRequest.length ||
          seg.index < 0 ||
          originalRequest.slice(seg.start, seg.end) !== seg.text
        ) {
          quarantine.count += 1
          return false
        }
        return true
      })
    : []

  const candidates = Array.isArray(rawResult.candidates)
    ? rawResult.candidates.filter((cand): cand is AnalysisResult['candidates'][number] => {
        if (
          !isRecord(cand) ||
          typeof cand.id !== 'string' ||
          typeof cand.category !== 'string' ||
          !VALID_CANDIDATE_CATEGORIES.has(cand.category) ||
          typeof cand.statement !== 'string' ||
          typeof cand.segmentId !== 'string' ||
          !isRecord(cand.evidence)
        ) {
          quarantine.count += 1
          return false
        }
        const ev = cand.evidence as unknown as Evidence
        if (
          typeof ev.quote !== 'string' ||
          typeof ev.start !== 'number' ||
          typeof ev.end !== 'number' ||
          typeof ev.sourceReference !== 'string' ||
          ev.quote !== cand.statement ||
          !validateEvidence(ev, originalRequest).valid
        ) {
          quarantine.count += 1
          return false
        }
        return true
      })
    : []

  const validationIssues = Array.isArray(rawResult.validationIssues)
    ? rawResult.validationIssues.filter((issue): issue is AnalysisResult['validationIssues'][number] =>
        isRecord(issue) &&
        typeof issue.source === 'string' &&
        VALID_ISSUE_SOURCES.has(issue.source) &&
        typeof issue.sourceId === 'string' &&
        typeof issue.code === 'string' &&
        typeof issue.message === 'string',
      )
    : []

  if (quarantine.count > 0) {
    warnings.push(`Quarantined ${quarantine.count} invalid or tampered evidence/finding item(s) during load.`)
  }

  return {
    originalRequest,
    projectType,
    detectedProjectType,
    analysisContext: sanitizeContext(rawResult.analysisContext),
    segments,
    candidates,
    budgetExpressions: Array.isArray(rawResult.budgetExpressions)
      ? (rawResult.budgetExpressions.filter((b) =>
          isRecord(b) && isRecord(b.evidence) && validateEvidence(b.evidence as unknown as Evidence, originalRequest).valid,
        ) as AnalysisResult['budgetExpressions'])
      : [],
    checklistDecisions,
    confirmedRequirements,
    unclearRequirements,
    missingDecisions,
    requirements,
    contradictions,
    impliedDependencies,
    questions,
    clarifications,
    readiness,
    clarificationReadiness,
    contextWarnings: Array.isArray(rawResult.contextWarnings)
      ? rawResult.contextWarnings.filter((w): w is string => typeof w === 'string')
      : [],
    validationIssues,
    brief: isRecord(rawResult.brief)
      ? {
          title: typeof rawResult.brief.title === 'string' ? rawResult.brief.title : 'Project brief',
          requirements,
          openQuestions: Array.isArray(rawResult.brief.openQuestions)
            ? (rawResult.brief.openQuestions.filter((oq) =>
                isRecord(oq) && typeof oq.id === 'string' && typeof oq.question === 'string' && Array.isArray(oq.requirementIds),
              ) as AnalysisResult['brief']['openQuestions'])
            : [],
        }
      : { title: 'Project brief', requirements, openQuestions: [] },
  }
}

function sanitizeBriefEntries(
  rawEntries: unknown,
  originalRequest: string,
  quarantine: { count: number },
): BriefEntry[] {
  if (!Array.isArray(rawEntries)) return []
  const sanitized: BriefEntry[] = []

  for (const raw of rawEntries) {
    if (
      !isRecord(raw) ||
      typeof raw.id !== 'string' ||
      typeof raw.text !== 'string' ||
      raw.text.length > MAX_BRIEF_ENTRY_TEXT_LENGTH ||
      (raw.status !== 'confirmed' && raw.status !== 'to-be-confirmed' && raw.status !== 'context')
    ) {
      quarantine.count += 1
      continue
    }

    const rawEvidence = Array.isArray(raw.evidence) ? raw.evidence : []
    const validEvidence = filterValidEvidenceList(rawEvidence, originalRequest, quarantine)
    const hadInvalidEvidence = validEvidence.length !== rawEvidence.length

    if (raw.status === 'confirmed') {
      // "No quote, no claim": a confirmed engine entry MUST carry >= 1 valid
      // evidence span and must not contain tampered evidence.
      if (validEvidence.length === 0 || hadInvalidEvidence) {
        quarantine.count += 1
        continue
      }
    } else if (raw.status === 'to-be-confirmed') {
      if (raw.id.startsWith('missing-')) {
        // Missing decisions must never carry fabricated evidence.
        if (rawEvidence.length > 0) {
          quarantine.count += 1
          continue
        }
      } else if (raw.id.startsWith('contradiction-')) {
        if (validEvidence.length < 2 || hadInvalidEvidence) {
          quarantine.count += 1
          continue
        }
      } else if (raw.id.startsWith('unclear-') || rawEvidence.length > 0) {
        if (validEvidence.length === 0 || hadInvalidEvidence) {
          quarantine.count += 1
          continue
        }
      }
    }

    sanitized.push({
      id: raw.id,
      text: raw.text,
      status: raw.status,
      evidence: validEvidence,
      ...(typeof raw.sourceRequirementId === 'string' ? { sourceRequirementId: raw.sourceRequirementId } : {}),
      origin: 'engine',
    })
  }

  return sanitized
}

function sanitizeGeneratedBrief(
  rawBrief: unknown,
  originalRequest: string,
  quarantine: { count: number },
): GeneratedBriefDocument | null {
  if (
    !isRecord(rawBrief) ||
    typeof rawBrief.title !== 'string' ||
    rawBrief.title.length > MAX_BRIEF_TITLE_LENGTH ||
    !Array.isArray(rawBrief.sections) ||
    rawBrief.sections.length > MAX_BRIEF_SECTIONS
  ) {
    return null
  }
  return {
    title: rawBrief.title,
    sections: rawBrief.sections
      .filter((s): s is Record<string, unknown> =>
        isRecord(s) &&
        typeof s.id === 'string' &&
        typeof s.heading === 'string' &&
        s.heading.length <= MAX_BRIEF_HEADING_LENGTH &&
        typeof s.content === 'string' &&
        s.content.length <= MAX_BRIEF_CONTENT_LENGTH,
      )
      .map((s) => ({
        id: s.id as string,
        heading: s.heading as string,
        content: s.content as string,
        entries: sanitizeBriefEntries(s.entries, originalRequest, quarantine),
      })),
  }
}

function checkEditableBriefBounds(rawBrief: unknown): string | null {
  if (rawBrief === null || rawBrief === undefined) return null
  if (!isRecord(rawBrief)) return 'Stored editableBrief is malformed.'
  if (typeof rawBrief.title !== 'string' || rawBrief.title.length > MAX_BRIEF_TITLE_LENGTH) {
    return `Stored brief title exceeds the ${MAX_BRIEF_TITLE_LENGTH} character limit.`
  }
  if (!Array.isArray(rawBrief.sections) || rawBrief.sections.length > MAX_BRIEF_SECTIONS) {
    return 'Stored brief sections exceed allowed bounds.'
  }
  for (const section of rawBrief.sections) {
    if (
      !isRecord(section) ||
      typeof section.heading !== 'string' ||
      section.heading.length > MAX_BRIEF_HEADING_LENGTH ||
      typeof section.content !== 'string' ||
      section.content.length > MAX_BRIEF_CONTENT_LENGTH
    ) {
      return `Stored brief section exceeds the ${MAX_BRIEF_CONTENT_LENGTH} character limit.`
    }
  }
  if (Array.isArray(rawBrief.userNotes)) {
    if (rawBrief.userNotes.length > MAX_BRIEF_NOTES) {
      return 'Stored brief notes exceed allowed bounds.'
    }
    for (const note of rawBrief.userNotes) {
      if (!isRecord(note) || typeof note.text !== 'string' || note.text.length > MAX_BRIEF_NOTE_LENGTH) {
        return `Stored brief note exceeds the ${MAX_BRIEF_NOTE_LENGTH} character limit.`
      }
    }
  }
  return null
}

function sanitizeEditableBrief(
  rawBrief: unknown,
  originalRequest: string,
  quarantine: { count: number },
): EditableBriefDocument | null {
  if (!isRecord(rawBrief) || typeof rawBrief.title !== 'string' || !Array.isArray(rawBrief.sections)) return null
  return {
    title: rawBrief.title,
    generatedTitle: typeof rawBrief.generatedTitle === 'string' && rawBrief.generatedTitle.length <= MAX_BRIEF_TITLE_LENGTH
      ? rawBrief.generatedTitle
      : rawBrief.title,
    titleEdited: Boolean(rawBrief.titleEdited),
    sections: rawBrief.sections
      .filter((s): s is Record<string, unknown> =>
        isRecord(s) &&
        typeof s.id === 'string' &&
        typeof s.heading === 'string' &&
        s.heading.length <= MAX_BRIEF_HEADING_LENGTH &&
        typeof s.content === 'string' &&
        s.content.length <= MAX_BRIEF_CONTENT_LENGTH,
      )
      .map((s) => ({
        id: s.id as string,
        heading: s.heading as string,
        content: s.content as string,
        generatedHeading: typeof s.generatedHeading === 'string' && s.generatedHeading.length <= MAX_BRIEF_HEADING_LENGTH
          ? s.generatedHeading
          : (s.heading as string),
        generatedContent: typeof s.generatedContent === 'string' && s.generatedContent.length <= MAX_BRIEF_CONTENT_LENGTH
          ? s.generatedContent
          : (s.content as string),
        isEdited: Boolean(s.isEdited),
        entries: sanitizeBriefEntries(s.entries, originalRequest, quarantine),
      })),
    userNotes: Array.isArray(rawBrief.userNotes)
      ? rawBrief.userNotes
          .filter((n): n is Record<string, unknown> =>
            isRecord(n) && typeof n.id === 'string' && typeof n.text === 'string' && n.text.length <= MAX_BRIEF_NOTE_LENGTH,
          )
          .map((n) => ({ id: n.id as string, text: n.text as string, origin: 'user' as const }))
      : [],
  }
}

function sanitizeChecklist(
  rawChecklist: unknown,
  originalRequest: string,
  quarantine: { count: number },
): DeliverablesChecklist | null {
  if (!isRecord(rawChecklist) || !Array.isArray(rawChecklist.items)) return null
  const items: DeliverablesChecklist['items'] = []
  for (const item of rawChecklist.items.slice(0, MAX_CHECKLIST_ITEMS)) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.description !== 'string' ||
      item.description.length > MAX_CHECKLIST_DESCRIPTION_LENGTH ||
      (item.status !== 'confirmed' && item.status !== 'unclear' && item.status !== 'missing')
    ) {
      quarantine.count += 1
      continue
    }

    const note = typeof item.note === 'string' ? item.note.slice(0, MAX_CHECKLIST_NOTE_LENGTH) : ''

    if (item.origin === 'user') {
      items.push({
        id: item.id,
        description: item.description,
        status: item.status,
        completed: Boolean(item.completed),
        note,
        evidence: [],
        origin: 'user',
        statusSource: 'user',
      })
      continue
    }

    const rawEvidence = Array.isArray(item.evidence) ? item.evidence : []
    const validEvidence = filterValidEvidenceList(rawEvidence, originalRequest, quarantine)
    const hadInvalidEvidence = validEvidence.length !== rawEvidence.length

    if (item.status === 'confirmed' || item.status === 'unclear') {
      // Analysis-origin confirmed/unclear items MUST retain valid evidence.
      if (validEvidence.length === 0 || hadInvalidEvidence) {
        quarantine.count += 1
        continue
      }
    } else if (rawEvidence.length > 0) {
      // Missing checklist items must never carry evidence.
      quarantine.count += 1
      continue
    }

    items.push({
      id: item.id,
      description: item.description,
      status: item.status,
      completed: Boolean(item.completed),
      note,
      evidence: validEvidence,
      origin: 'analysis',
      statusSource: 'engine',
      sourceRequirementId: typeof item.sourceRequirementId === 'string' ? item.sourceRequirementId : item.id,
    })
  }
  const nextUserItemId = typeof rawChecklist.nextUserItemId === 'number' && Number.isInteger(rawChecklist.nextUserItemId) && rawChecklist.nextUserItemId >= 1
    ? rawChecklist.nextUserItemId
    : 1
  return { items, nextUserItemId }
}

function sanitizeQuestionWorkspace(
  rawWorkspace: unknown,
  originalRequest: string,
  quarantine: { count: number },
): QuestionWorkspace | null {
  if (!isRecord(rawWorkspace) || !Array.isArray(rawWorkspace.items)) return null
  const items = rawWorkspace.items
    .slice(0, MAX_QUESTION_ITEMS)
    .filter((item): item is Record<string, unknown> =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.wording === 'string' &&
      item.wording.length <= MAX_QUESTION_TEXT_LENGTH &&
      (item.priority === 'must' || item.priority === 'should' || item.priority === 'nice-to-have'),
    )
    .map((item) => {
      const origin = item.origin === 'user' ? 'user' : 'engine'
      return {
        id: item.id as string,
        origin: origin as 'engine' | 'user',
        originalQuestion: typeof item.originalQuestion === 'string' ? item.originalQuestion : null,
        wording: item.wording as string,
        priority: item.priority as 'must' | 'should' | 'nice-to-have',
        originalPriority: (
          item.originalPriority === 'must' ||
          item.originalPriority === 'should' ||
          item.originalPriority === 'nice-to-have'
            ? item.originalPriority
            : null
        ) as 'must' | 'should' | 'nice-to-have' | null,
        relatedDecisionId: typeof item.relatedDecisionId === 'string' ? item.relatedDecisionId : null,
        reason: typeof item.reason === 'string' ? item.reason : '',
        evidenceReferences: origin === 'engine'
          ? filterValidEvidenceList(item.evidenceReferences, originalRequest, quarantine)
          : [],
        resolved: Boolean(item.resolved),
        wordingEdited: Boolean(item.wordingEdited),
        priorityEdited: Boolean(item.priorityEdited),
      }
    })
  const nextUserQuestionId = typeof rawWorkspace.nextUserQuestionId === 'number' && Number.isInteger(rawWorkspace.nextUserQuestionId) && rawWorkspace.nextUserQuestionId >= 1
    ? rawWorkspace.nextUserQuestionId
    : 1
  return { items, nextUserQuestionId }
}

/**
 * Migrates legacy (v0) or validates current (v1) persisted project records,
 * strictly enforcing schema bounds and re-validating every stored evidence span
 * against originalRequest. Forces local guest ownership when forceLocalGuest=true.
 */
export function hydrateProjectRecord(
  rawInput: unknown,
  options: { forceLocalGuest?: boolean } = {},
): HydrateProjectResult {
  const cleaned = stripUnsafeKeys(rawInput)
  if (!isRecord(cleaned)) {
    return { ok: false, code: 'corrupted-record', message: 'Stored project data is not a valid object.' }
  }

  let migrated = false
  let working: Record<string, unknown> = cleaned

  // Support explicit v0 -> v1 migration (legacy records lacking schemaVersion).
  if (working.schemaVersion === undefined || working.schemaVersion === 0) {
    migrated = true
    working = {
      ...working,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      storageMode: 'local-guest',
      ownerId: null,
      revision: typeof working.revision === 'number' && Number.isInteger(working.revision) && working.revision >= 1
        ? working.revision
        : 1,
      draftRequest: typeof working.draftRequest === 'string'
        ? working.draftRequest
        : typeof working.originalRequest === 'string'
          ? working.originalRequest
          : '',
      quarantinedEvidenceCount: 0,
    }
  } else if (typeof working.schemaVersion !== 'number' || !Number.isInteger(working.schemaVersion)) {
    return { ok: false, code: 'corrupted-record', message: 'Stored project schemaVersion is invalid.' }
  } else if (working.schemaVersion > PROJECT_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'unsupported-schema',
      message: `Project schema version ${working.schemaVersion} is newer than supported version ${PROJECT_SCHEMA_VERSION}.`,
    }
  }

  if (!isValidProjectId(working.id)) {
    return { ok: false, code: 'corrupted-record', message: 'Stored project ID is missing or not a valid UUID.' }
  }
  const nameCheck = typeof working.name === 'string' ? validateProjectName(working.name) : { valid: false as const, message: '' }
  if (!nameCheck.valid) {
    return { ok: false, code: 'corrupted-record', message: 'Stored project name is missing or invalid.' }
  }
  if (!isIsoTimestamp(working.createdAt) || !isIsoTimestamp(working.updatedAt)) {
    return { ok: false, code: 'corrupted-record', message: 'Stored project timestamps are invalid.' }
  }
  if (typeof working.revision !== 'number' || !Number.isInteger(working.revision) || working.revision < 1) {
    return { ok: false, code: 'corrupted-record', message: 'Stored project revision number is invalid.' }
  }
  const briefBoundsError = checkEditableBriefBounds(working.editableBrief)
  if (briefBoundsError) {
    return { ok: false, code: 'corrupted-record', message: briefBoundsError }
  }

  const warnings: string[] = []
  if (migrated) warnings.push('Migrated project record from legacy schema v0 to v1.')

  const quarantine = { count: 0 }
  const analysisResult = sanitizeAnalysisResult(working.analysisResult, warnings, quarantine)
  const originalRequest = analysisResult?.originalRequest ?? (typeof working.originalRequest === 'string' ? working.originalRequest.slice(0, MAX_REQUEST_LENGTH) : '')
  const draftRequest = typeof working.draftRequest === 'string' ? working.draftRequest.slice(0, MAX_REQUEST_LENGTH) : originalRequest

  const generatedBrief = analysisResult ? sanitizeGeneratedBrief(working.generatedBrief, originalRequest, quarantine) : null
  const editableBrief = analysisResult ? sanitizeEditableBrief(working.editableBrief, originalRequest, quarantine) : null
  const checklist = analysisResult ? sanitizeChecklist(working.checklist, originalRequest, quarantine) : null
  const questionWorkspace = analysisResult ? sanitizeQuestionWorkspace(working.questionWorkspace, originalRequest, quarantine) : null

  const clarifications = normalizeClarifications(
    Array.isArray(working.clarifications) ? (working.clarifications as ClientClarification[]) : [],
    analysisResult?.questions ?? [],
  )
  if (analysisResult) {
    analysisResult.clarifications = clarifications
    analysisResult.clarificationReadiness = computeClarificationReadiness(analysisResult.checklistDecisions, clarifications)
  }

  // Never trust arbitrary stored owner/role metadata in local guest storage.
  const storageMode: ProjectStorageMode = options.forceLocalGuest
    ? 'local-guest'
    : (working.storageMode === 'cloud' ? 'cloud' : 'local-guest')
  const ownerId = options.forceLocalGuest
    ? null
    : (typeof working.ownerId === 'string' ? working.ownerId : null)

  return {
    ok: true,
    migrated,
    warnings,
    record: {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: working.id,
      name: nameCheck.name,
      storageMode,
      ownerId,
      createdAt: working.createdAt,
      updatedAt: working.updatedAt,
      revision: working.revision,
      originalRequest,
      draftRequest,
      analysisContext: sanitizeContext(working.analysisContext),
      analysisResult,
      generatedBrief,
      editableBrief,
      checklist,
      questionWorkspace,
      clarifications,
      quarantinedEvidenceCount: quarantine.count,
    },
  }
}
