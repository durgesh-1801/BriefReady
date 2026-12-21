import { evaluateChecklistDecisions, detectProjectType } from './checklists.ts'
import { detectPotentialContradictions } from './contradictions.ts'
import { validateEvidence, validateRequirementEvidence } from './evidenceValidator.ts'
import { extractCandidates } from './extractors.ts'
import { generateClientQuestions } from './questionGenerator.ts'
import { segmentRequest } from './segmenter.ts'
import { detectVagueTerms } from './vagueTerms.ts'
import type {
  AnalysisResult,
  AnalysisValidationIssue,
  EvidencedRequirement,
  Evidence,
  MissingRequirement,
  Requirement,
} from './types.ts'
import type { ChecklistDecision } from './checklists.ts'
import type { ExtractionCandidate } from './extractors.ts'
import type { VagueTermDetection } from './vagueTerms.ts'

/** Runs the deterministic, evidence-first BriefReady analysis pipeline. */
export function analyzeRequest(originalRequest: string): AnalysisResult {
  const segments = segmentRequest(originalRequest)
  const candidates = extractCandidates(originalRequest)
  const vaguePhrases = detectVagueTerms(originalRequest)
  const contradictions = detectPotentialContradictions(originalRequest)
  const projectType = detectProjectType(originalRequest)
  const checklistDecisions = evaluateChecklistDecisions(
    originalRequest,
    projectType,
    candidates,
    vaguePhrases,
    contradictions,
  )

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
  const addressedDecisions = checklistDecisions.filter((decision) => decision.status === 'addressed-clearly').length
  const applicableDecisions = checklistDecisions.length
  const readiness = {
    addressedDecisions,
    applicableDecisions,
    percentage: applicableDecisions === 0
      ? 0
      : Math.round((addressedDecisions / applicableDecisions) * 100),
  }

  return {
    originalRequest,
    projectType,
    segments,
    candidates,
    checklistDecisions,
    confirmedRequirements,
    unclearRequirements,
    missingDecisions,
    requirements,
    contradictions,
    questions,
    readiness,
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
