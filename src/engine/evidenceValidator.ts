import type { Evidence, EvidenceValidationState } from './types'

export type EvidenceValidationIssueCode =
  | 'empty-quote'
  | 'invalid-offsets'
  | 'quote-not-found'
  | 'start-offset-mismatch'
  | 'end-offset-mismatch'

export interface EvidenceValidationIssue {
  code: EvidenceValidationIssueCode
  message: string
}

export type RequirementEvidenceIssueCode =
  | 'invalid-requirement-shape'
  | 'unsupported-classification'
  | 'invalid-evidence-list'
  | 'evidence-required'
  | 'missing-requirement-has-evidence'
  | 'invalid-evidence-item'
  | EvidenceValidationIssueCode

export interface RequirementEvidenceIssue {
  code: RequirementEvidenceIssueCode
  message: string
  evidenceIndex?: number
}

export type RequirementEvidenceValidationResult =
  | { valid: true }
  | { valid: false; issues: RequirementEvidenceIssue[] }

export type EvidenceValidationResult =
  | { valid: true; evidence: Evidence }
  | { valid: false; evidence: Evidence; issues: EvidenceValidationIssue[] }

/**
 * Checks evidence against the original request without changing either value.
 * Offsets use JavaScript string indexing (UTF-16 code units); end is exclusive.
 */
export function validateEvidence(
  evidence: Evidence,
  originalRequest: string,
): EvidenceValidationResult {
  if (evidence.quote.length === 0) {
    return invalid(evidence, 'empty-quote', 'Evidence quote must not be empty.')
  }

  const { start, end, quote } = evidence
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < 0 ||
    start >= end ||
    end > originalRequest.length
  ) {
    return invalid(
      evidence,
      'invalid-offsets',
      'Evidence offsets must be integer positions within the request, with start before end.',
    )
  }

  const textAtOffsets = originalRequest.slice(start, end)
  if (textAtOffsets === quote) {
    return { valid: true, evidence }
  }

  if (!originalRequest.includes(quote)) {
    return invalid(
      evidence,
      'quote-not-found',
      'The evidence quote does not occur exactly in the original request.',
    )
  }

  if (originalRequest.slice(start, start + quote.length) === quote) {
    return invalid(
      evidence,
      'end-offset-mismatch',
      'The quote begins at the supplied start offset, but the end offset is incorrect.',
    )
  }

  return invalid(
    evidence,
    'start-offset-mismatch',
    'The quote exists in the original request, but not at the supplied start offset.',
  )
}

/** Validates a runtime requirement payload and its evidence against the source. */
export function validateRequirementEvidence(
  value: unknown,
  originalRequest: string,
): RequirementEvidenceValidationResult {
  if (!isRecord(value)) {
    return requirementInvalid(
      'invalid-requirement-shape',
      'Requirement must be an object.',
    )
  }

  if (
    typeof value.id !== 'string' ||
    typeof value.description !== 'string' ||
    typeof value.reason !== 'string' ||
    typeof value.editable !== 'boolean'
  ) {
    return requirementInvalid(
      'invalid-requirement-shape',
      'Requirement id, description, reason, or editable state has an invalid type.',
    )
  }

  const classification = value.classification
  if (
    classification !== 'confirmed' &&
    classification !== 'unclear' &&
    classification !== 'missing'
  ) {
    return requirementInvalid(
      'unsupported-classification',
      'Requirement classification must be confirmed, unclear, or missing.',
    )
  }

  if (!Array.isArray(value.evidence)) {
    return requirementInvalid(
      'invalid-evidence-list',
      'Requirement evidence must be an array.',
    )
  }

  if (classification === 'missing') {
    if (value.evidence.length !== 0) {
      return requirementInvalid(
        'missing-requirement-has-evidence',
        'Missing requirements must have an empty evidence array.',
      )
    }
    if (value.validation !== 'not-applicable') {
      return requirementInvalid(
        'invalid-requirement-shape',
        'Missing requirements must use the not-applicable validation state.',
      )
    }
    return { valid: true }
  }

  if (value.evidence.length === 0) {
    return requirementInvalid(
      'evidence-required',
      `${classification === 'confirmed' ? 'Confirmed' : 'Unclear'} requirements must include evidence.`,
    )
  }

  if (!isEvidenceValidationState(value.validation)) {
    return requirementInvalid(
      'invalid-requirement-shape',
      'Confirmed and unclear requirements must use a recognized validation state.',
    )
  }

  const issues: RequirementEvidenceIssue[] = []
  for (const [evidenceIndex, candidate] of value.evidence.entries()) {
    if (!isEvidence(candidate)) {
      issues.push({
        code: 'invalid-evidence-item',
        message: 'Evidence must include a string quote, numeric offsets, and a string source reference.',
        evidenceIndex,
      })
      continue
    }

    const result = validateEvidence(candidate, originalRequest)
    if (!result.valid) {
      for (const issue of result.issues) {
        issues.push({ ...issue, evidenceIndex })
      }
    }
  }

  return issues.length === 0 ? { valid: true } : { valid: false, issues }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isEvidence(value: unknown): value is Evidence {
  return (
    isRecord(value) &&
    typeof value.quote === 'string' &&
    typeof value.start === 'number' &&
    typeof value.end === 'number' &&
    typeof value.sourceReference === 'string'
  )
}

function isEvidenceValidationState(value: unknown): value is EvidenceValidationState {
  return value === 'not-validated' || value === 'valid' || value === 'invalid'
}

function requirementInvalid(
  code: RequirementEvidenceIssueCode,
  message: string,
): RequirementEvidenceValidationResult {
  return { valid: false, issues: [{ code, message }] }
}

function invalid(
  evidence: Evidence,
  code: EvidenceValidationIssueCode,
  message: string,
): EvidenceValidationResult {
  return { valid: false, evidence, issues: [{ code, message }] }
}
