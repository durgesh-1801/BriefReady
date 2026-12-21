/** A verbatim span from the original client request. End offsets are exclusive. */
import type { ChecklistDecision, ProjectType } from './checklists.ts'
import type { PotentialContradiction } from './contradictions.ts'
import type { ExtractionCandidate } from './extractors.ts'
import type { RequestSegment } from './segmenter.ts'
import type { GeneratedClientQuestion } from './questionGenerator.ts'

export interface Evidence {
  quote: string
  start: number
  end: number
  sourceReference: string
}

export type Classification = 'confirmed' | 'unclear' | 'missing'

export type EvidenceValidationState = 'not-validated' | 'valid' | 'invalid'

interface RequirementBase {
  id: string
  description: string
  reason: string
  editable: boolean
}

/** Confirmed and unclear requirements always have at least one evidence span. */
export interface EvidencedRequirement extends RequirementBase {
  classification: 'confirmed' | 'unclear'
  evidence: [Evidence, ...Evidence[]]
  validation: EvidenceValidationState
}

/** Missing decisions are inferred from absence and must never carry evidence. */
export interface MissingRequirement extends RequirementBase {
  classification: 'missing'
  evidence: []
  validation: 'not-applicable'
}

export type Requirement = EvidencedRequirement | MissingRequirement

export interface ClientQuestion {
  id: string
  question: string
  requirementIds: string[]
}

export interface ProjectBrief {
  title?: string
  summary?: string
  requirements: Requirement[]
  openQuestions: ClientQuestion[]
}

export interface AnalysisResult {
  originalRequest: string
  projectType: ProjectType
  segments: RequestSegment[]
  candidates: ExtractionCandidate[]
  checklistDecisions: ChecklistDecision[]
  confirmedRequirements: EvidencedRequirement[]
  unclearRequirements: EvidencedRequirement[]
  missingDecisions: MissingRequirement[]
  /** All final requirements, grouped above and retained here for brief consumers. */
  requirements: Requirement[]
  contradictions: PotentialContradiction[]
  questions: GeneratedClientQuestion[]
  readiness: ReadinessInformation
  validationIssues: AnalysisValidationIssue[]
  brief: ProjectBrief
}

export interface ReadinessInformation {
  addressedDecisions: number
  applicableDecisions: number
  percentage: number
}

export interface AnalysisValidationIssue {
  source: 'candidate' | 'vague-term' | 'checklist-decision' | 'contradiction' | 'requirement'
  sourceId: string
  code: string
  message: string
}
