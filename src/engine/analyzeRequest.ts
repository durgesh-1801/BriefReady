import { extractBudgetExpressions } from './budget.ts'
import { evaluateChecklistDecisions, detectProjectType } from './checklists.ts'
import { detectPotentialContradictions } from './contradictions.ts'
import { normalizeDateExpression } from './dateNormalization.ts'
import { validateEvidence, validateRequirementEvidence } from './evidenceValidator.ts'
import { extractCandidates } from './extractors.ts'
import { generateClientQuestions } from './questionGenerator.ts'
import { segmentRequest } from './segmenter.ts'
import { detectVagueTerms } from './vagueTerms.ts'
import type {
  AnalysisContext,
  AnalysisResult,
  AnalysisValidationIssue,
  ClarificationReadinessInformation,
  ClientClarification,
  EvidencedRequirement,
  Evidence,
  ImpliedDependency,
  MissingRequirement,
  Requirement,
} from './types.ts'
import type { ChecklistDecision } from './checklists.ts'
import type { ExtractionCandidate } from './extractors.ts'
import type { VagueTermDetection } from './vagueTerms.ts'

/** Runs the deterministic, evidence-first BriefReady analysis pipeline. */
export function analyzeRequest(
  originalRequest: string,
  context: AnalysisContext = {},
): AnalysisResult {
  const segments = segmentRequest(originalRequest)
  const candidates = extractCandidates(originalRequest, segments)
  const vaguePhrases = detectVagueTerms(originalRequest, segments)
  const budgetExpressions = extractBudgetExpressions(originalRequest, segments, context.currencyHint)
  const contradictions = detectPotentialContradictions(
    originalRequest,
    segments,
    candidates,
    budgetExpressions,
  )
  const detectedProjectType = detectProjectType(originalRequest, candidates)
  const projectType = context.projectTypeOverride ?? detectedProjectType
  const checklistDecisions = evaluateChecklistDecisions(
    originalRequest,
    projectType,
    candidates,
    vaguePhrases,
    contradictions,
    undefined,
    {
      domainProfile: context.domainProfile,
      budgetExpressions,
      segments,
    },
  )

  const contextWarnings: string[] = []
  for (const expr of budgetExpressions) {
    if (expr.validity === 'invalid-negative') {
      contextWarnings.push(
        `Budget wording “${expr.raw}” is negative and cannot be confirmed as a project budget.`,
      )
    } else if (expr.validity === 'invalid-zero') {
      contextWarnings.push(
        `Budget wording “${expr.raw}” is zero and cannot be confirmed as a project budget.`,
      )
    } else if (expr.validity === 'ambiguous-range') {
      contextWarnings.push(
        `Budget wording “${expr.raw}” contains adjacent numbers without a range separator. Confirm the intended amount or range.`,
      )
    } else if (expr.currencySource === 'context-hint') {
      contextWarnings.push(
        `Budget amount “${expr.raw}” has no currency stated in the original request; interpreted with the ${expr.currency} context hint for review only.`,
      )
    }
  }
  for (const candidate of candidates) {
    if (candidate.category !== 'timeline') continue
    const normalized = normalizeDateExpression(candidate.statement)
    if (normalized?.kind === 'ambiguous-slash') {
      contextWarnings.push(
        `Date “${normalized.isoKey}” is ambiguous (could mean ${normalized.candidates[0]} or ${normalized.candidates[1]}). Confirm day/month ordering.`,
      )
    }
  }

  const validationIssues: AnalysisValidationIssue[] = []
  const confirmedRequirements: EvidencedRequirement[] = []
  const unclearRequirements: EvidencedRequirement[] = []
  const missingDecisions: MissingRequirement[] = []
  const seenRequirements = new Set<string>()

  const addEvidencedRequirement = (
    id: string,
    description: string,
    reason: string,
    evidence: readonly Evidence[],
    classification: 'confirmed' | 'unclear',
    source: AnalysisValidationIssue['source'],
    sourceId: string,
  ): void => {
    const tuple = nonEmptyEvidence(evidence)
    if (!tuple) return

    let invalid = false
    for (const item of tuple) {
      const validation = validateEvidence(item, originalRequest)
      if (validation.valid) continue
      invalid = true
      for (const issue of validation.issues) {
        validationIssues.push({ source, sourceId, code: issue.code, message: issue.message })
      }
    }
    if (invalid) return

    const requirement: EvidencedRequirement = {
      id,
      description,
      classification,
      evidence: tuple,
      reason,
      validation: 'valid',
      editable: true,
    }
    const runtimeValidation = validateRequirementEvidence(requirement, originalRequest)
    if (!runtimeValidation.valid) {
      for (const issue of runtimeValidation.issues) {
        validationIssues.push({ source: 'requirement', sourceId: id, code: issue.code, message: issue.message })
      }
      return
    }

    const key = requirementKey(requirement)
    if (seenRequirements.has(key)) return
    seenRequirements.add(key)
    if (classification === 'confirmed') confirmedRequirements.push(requirement)
    else unclearRequirements.push(requirement)
  }

  for (const candidate of candidates) {
    if (!validateCandidate(candidate, originalRequest, validationIssues)) continue
    const matchedVagueTerms = vaguePhrases.filter((item) => evidenceOverlaps(item.evidence, candidate.evidence))
    const matchedContradictions = contradictions.filter((item) =>
      evidenceOverlaps(item.first.evidence, candidate.evidence) ||
      evidenceOverlaps(item.second.evidence, candidate.evidence),
    )
    const conflictEvidence = matchedContradictions.flatMap((item) => [item.first.evidence, item.second.evidence])
    const unclear = matchedVagueTerms.length > 0 || matchedContradictions.length > 0
    const evidence = uniqueEvidence([candidate.evidence, ...conflictEvidence])
    const reason = matchedContradictions[0]?.explanation ??
      matchedVagueTerms[0]?.reason ??
      `The request explicitly states this ${candidate.category} and its source quote passed exact evidence validation.`

    addEvidencedRequirement(
      candidate.id,
      candidate.statement,
      reason,
      evidence,
      unclear ? 'unclear' : 'confirmed',
      'candidate',
      candidate.id,
    )
  }

  // Vague phrases are kept as their own exact, editable unresolved requirements.
  for (const detection of vaguePhrases) {
    if (!validateVagueDetection(detection, originalRequest, validationIssues)) continue
    addEvidencedRequirement(
      detection.id,
      detection.phrase,
      detection.reason,
      [detection.evidence],
      'unclear',
      'vague-term',
      detection.id,
    )
  }

  for (const decision of checklistDecisions) {
    if (decision.status === 'missing') {
      const requirement: MissingRequirement = {
        id: `missing-${decision.key}`,
        description: decision.label,
        classification: 'missing',
        evidence: [],
        reason: decision.explanation,
        validation: 'not-applicable',
        editable: true,
      }
      const runtimeValidation = validateRequirementEvidence(requirement, originalRequest)
      if (!runtimeValidation.valid) {
        for (const issue of runtimeValidation.issues) {
          validationIssues.push({
            source: 'requirement',
            sourceId: requirement.id,
            code: issue.code,
            message: issue.message,
          })
        }
      } else {
        missingDecisions.push(requirement)
      }
      continue
    }

    if (!validateDecision(decision, originalRequest, validationIssues)) continue
    const classification = decision.status === 'addressed-clearly' ? 'confirmed' : 'unclear'
    // Candidate and vague phrase requirements already represent these exact spans.
    const priorRequirements = classification === 'unclear'
      ? unclearRequirements
      : [...confirmedRequirements, ...unclearRequirements]
    const unrepresentedEvidence = decision.evidence.filter((item) =>
      !hasEvidenceAtOffset(priorRequirements, item),
    )
    if (unrepresentedEvidence.length === 0) continue
    const reason = decision.status === 'potentially-conflicting'
      ? decision.explanation
      : decision.explanation
    addEvidencedRequirement(
      `decision-${decision.key}`,
      unrepresentedEvidence[0]?.quote ?? decision.label,
      reason,
      unrepresentedEvidence,
      classification,
      'checklist-decision',
      decision.key,
    )
  }

  const questions = generateClientQuestions(
    projectType,
    checklistDecisions,
    candidates,
    vaguePhrases,
    contradictions,
  ).filter((question) => {
    let valid = true
    for (const evidence of question.evidenceReferences) {
      const result = validateEvidence(evidence, originalRequest)
      if (result.valid) continue
      valid = false
      for (const issue of result.issues) {
        validationIssues.push({
          source: 'checklist-decision',
          sourceId: question.relatedDecisionId,
          code: issue.code,
          message: issue.message,
        })
      }
    }
    return valid
  })

  const requirements: Requirement[] = [
    ...confirmedRequirements,
    ...unclearRequirements,
    ...missingDecisions,
  ]
  const impliedDependencies = detectImpliedDependencies(confirmedRequirements)
  const normalizedClarifications = normalizeClarifications(context.clarifications ?? [], questions)
  const addressedDecisions = checklistDecisions.filter((decision) => decision.status === 'addressed-clearly').length
  const applicableDecisions = checklistDecisions.length
  const readiness = {
    addressedDecisions,
    applicableDecisions,
    percentage: applicableDecisions === 0
      ? 0
      : Math.round((addressedDecisions / applicableDecisions) * 100),
  }
  const clarificationReadiness = computeClarificationReadiness(checklistDecisions, normalizedClarifications)

  return {
    originalRequest,
    projectType,
    detectedProjectType,
    analysisContext: {
      ...(context.projectTypeOverride ? { projectTypeOverride: context.projectTypeOverride } : {}),
      ...(context.domainProfile ? { domainProfile: context.domainProfile } : {}),
      ...(context.currencyHint ? { currencyHint: context.currencyHint } : {}),
      ...(normalizedClarifications.length > 0 ? { clarifications: normalizedClarifications } : {}),
    },
    segments,
    candidates,
    budgetExpressions,
    checklistDecisions,
    confirmedRequirements,
    unclearRequirements,
    missingDecisions,
    requirements,
    contradictions,
    impliedDependencies,
    questions,
    clarifications: normalizedClarifications,
    readiness,
    clarificationReadiness,
    contextWarnings,
    validationIssues,
    brief: {
      title: 'Project brief',
      requirements,
      openQuestions: questions.map((question) => ({
        id: question.id,
        question: question.question,
        requirementIds: [question.relatedDecisionId],
      })),
    },
  }
}

export const MAX_CLARIFICATION_ANSWER_LENGTH = 2_000
export const MAX_CLARIFICATION_AUTHOR_LENGTH = 100

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/u

export function isValidClarificationTimestamp(value: unknown): value is string {
  return typeof value === 'string' && ISO_TIMESTAMP_PATTERN.test(value.trim()) && Number.isFinite(Date.parse(value.trim()))
}

export function normalizeClarifications(
  clarifications: readonly ClientClarification[],
  questions: readonly Pick<AnalysisResult['questions'][number], 'id' | 'relatedDecisionId'>[],
): ClientClarification[] {
  if (!Array.isArray(clarifications)) return []
  const decisionByQuestionId = new Map(questions.map((question) => [question.id, question.relatedDecisionId]))
  const deduped = new Map<string, ClientClarification>()

  for (const entry of clarifications) {
    if (typeof entry !== 'object' || entry === null) continue
    if (typeof entry.questionId !== 'string' || typeof entry.answer !== 'string') continue
    if (typeof entry.author !== 'string' || typeof entry.timestamp !== 'string') continue

    const questionId = entry.questionId.trim()
    const answer = entry.answer.trim().slice(0, MAX_CLARIFICATION_ANSWER_LENGTH)
    const timestamp = entry.timestamp.trim()
    if (!questionId || !answer || !isValidClarificationTimestamp(timestamp)) continue

    const author = (entry.author.trim() || 'Client').slice(0, MAX_CLARIFICATION_AUTHOR_LENGTH)
    const relatedDecisionId =
      typeof entry.relatedDecisionId === 'string' && entry.relatedDecisionId.trim().length > 0
        ? entry.relatedDecisionId.trim()
        : decisionByQuestionId.get(questionId)

    // Deduplicate by questionId (last write wins), keeping separate provenance.
    if (deduped.has(questionId)) deduped.delete(questionId)
    deduped.set(questionId, {
      questionId,
      answer,
      author,
      timestamp,
      ...(relatedDecisionId ? { relatedDecisionId } : {}),
    })
  }

  return Array.from(deduped.values())
}

export function computeClarificationReadiness(
  checklistDecisions: readonly ChecklistDecision[],
  clarifications: readonly ClientClarification[],
): ClarificationReadinessInformation {
  const applicableDecisions = checklistDecisions.length
  const initiallyAddressed = new Set(
    checklistDecisions.filter((decision) => decision.status === 'addressed-clearly').map((decision) => decision.key),
  )
  const clarifiedDecisionKeys = Array.from(new Set(
    clarifications
      .filter((entry) => entry.answer.trim().length > 0 && entry.relatedDecisionId)
      .map((entry) => entry.relatedDecisionId as string)
      .filter((key) =>
        checklistDecisions.some((decision) => decision.key === key) &&
        !initiallyAddressed.has(key),
      ),
  ))
  const addressedDecisions = initiallyAddressed.size + clarifiedDecisionKeys.length
  return {
    addressedDecisions,
    applicableDecisions,
    percentage: applicableDecisions === 0
      ? 0
      : Math.round((addressedDecisions / applicableDecisions) * 100),
    clarifiedDecisionKeys,
  }
}

const IMPLIED_DEPENDENCY_RULES: ReadonlyArray<{
  id: string
  pattern: RegExp
  dependency: string
  reason: string
}> = [
  {
    id: 'payment-ops',
    pattern: /\b(?:razorpay|upi|stripe|payments?|checkout)\b/iu,
    dependency: 'Merchant account, webhooks, refund flow, and payment compliance',
    reason: 'Accepting online payments requires account keys, failure/webhook handling, and refund rules not yet confirmed in the request.',
  },
  {
    id: 'auth-security',
    pattern: /\b(?:user authentication|authentication|login(?:\/sign[- ]?up)?)\b/iu,
    dependency: 'Password reset, session expiry, and role/permission matrix',
    reason: 'User login flows require recovery, security controls, and access-level decisions.',
  },
  {
    id: 'form-delivery',
    pattern: /\b(?:registration forms?|contact forms?|booking systems?)\b/iu,
    dependency: 'Notification routing, confirmation emails, and spam protection',
    reason: 'Public submission forms need a destination inbox/store, confirmation message, and anti-spam protection.',
  },
  {
    id: 'upload-safety',
    pattern: /\b(?:file uploads?)\b/iu,
    dependency: 'Allowed file types, size caps, storage quota, and security scanning',
    reason: 'Accepting files requires explicit storage and validation constraints.',
  },
  {
    id: 'hosting-access',
    pattern: /\b(?:vercel|netlify|cloudflare|aws|azure|google cloud|supabase|firebase)\b/iu,
    dependency: 'Account ownership, DNS access, billing tier, and environment secrets',
    reason: 'Deploying to managed infrastructure requires clear account ownership and credentials.',
  },
]

function detectImpliedDependencies(confirmedRequirements: readonly EvidencedRequirement[]): ImpliedDependency[] {
  const results: ImpliedDependency[] = []
  const seen = new Set<string>()
  for (const requirement of confirmedRequirements) {
    for (const rule of IMPLIED_DEPENDENCY_RULES) {
      if (seen.has(rule.id)) continue
      if (rule.pattern.test(requirement.description)) {
        seen.add(rule.id)
        results.push({
          id: `implied-${rule.id}`,
          triggerLabel: requirement.description,
          dependency: rule.dependency,
          reason: rule.reason,
          sourceEvidence: requirement.evidence[0],
          reviewAidOnly: true,
        })
      }
    }
  }
  return results
}

function validateCandidate(
  candidate: ExtractionCandidate,
  originalRequest: string,
  issues: AnalysisValidationIssue[],
): boolean {
  const result = validateEvidence(candidate.evidence, originalRequest)
  if (result.valid && candidate.statement === candidate.evidence.quote) return true
  if (!result.valid) {
    for (const issue of result.issues) {
      issues.push({ source: 'candidate', sourceId: candidate.id, code: issue.code, message: issue.message })
    }
  } else {
    issues.push({
      source: 'candidate',
      sourceId: candidate.id,
      code: 'candidate-quote-mismatch',
      message: 'Candidate statement must exactly match its validated evidence quote.',
    })
  }
  return false
}

function validateVagueDetection(
  detection: VagueTermDetection,
  originalRequest: string,
  issues: AnalysisValidationIssue[],
): boolean {
  const result = validateEvidence(detection.evidence, originalRequest)
  if (result.valid && detection.phrase === detection.evidence.quote) return true
  if (!result.valid) {
    for (const issue of result.issues) {
      issues.push({ source: 'vague-term', sourceId: detection.id, code: issue.code, message: issue.message })
    }
  } else {
    issues.push({
      source: 'vague-term',
      sourceId: detection.id,
      code: 'phrase-quote-mismatch',
      message: 'Vague phrase must exactly match its evidence quote.',
    })
  }
  return false
}

function validateDecision(
  decision: ChecklistDecision,
  originalRequest: string,
  issues: AnalysisValidationIssue[],
): boolean {
  let valid = true
  for (const [index, evidence] of decision.evidence.entries()) {
    const result = validateEvidence(evidence, originalRequest)
    if (result.valid) continue
    valid = false
    for (const issue of result.issues) {
      issues.push({
        source: 'checklist-decision',
        sourceId: `${decision.key}-${index}`,
        code: issue.code,
        message: issue.message,
      })
    }
  }
  return valid
}

function nonEmptyEvidence(evidence: readonly Evidence[]): [Evidence, ...Evidence[]] | undefined {
  const first = evidence[0]
  return first ? [first, ...evidence.slice(1)] : undefined
}

function uniqueEvidence(evidence: readonly Evidence[]): Evidence[] {
  const result: Evidence[] = []
  const seen = new Set<string>()
  for (const item of evidence) {
    const key = `${item.start}\u0000${item.end}\u0000${item.quote}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(item)
  }
  return result
}

function evidenceOverlaps(first: Evidence, second: Evidence): boolean {
  return first.start < second.end && second.start < first.end
}

function hasEvidenceAtOffset(requirements: readonly EvidencedRequirement[], evidence: Evidence): boolean {
  return requirements.some((requirement) => requirement.evidence.some((item) =>
    item.start === evidence.start && item.end === evidence.end && item.quote === evidence.quote,
  ))
}

function requirementKey(requirement: EvidencedRequirement): string {
  return `${requirement.classification}\u0000${requirement.description.toLocaleLowerCase('en-US')}\u0000${requirement.evidence[0].start}`
}
