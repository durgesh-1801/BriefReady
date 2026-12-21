import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  validateEvidence,
  validateRequirementEvidence,
} from '../src/engine/evidenceValidator.ts'
import type { Evidence } from '../src/engine/types.ts'

function evidenceFor(request: string, quote: string, start = request.indexOf(quote)): Evidence {
  return {
    quote,
    start,
    end: start + quote.length,
    sourceReference: 'Original request, clause 1',
  }
}

describe('validateEvidence', () => {
  it('accepts a valid exact quote at the specified offsets', () => {
    const request = 'Please design the account page for mobile.'
    const evidence = evidenceFor(request, 'account page')

    assert.deepStrictEqual(validateEvidence(evidence, request), { valid: true, evidence })
  })

  it('rejects a quote absent from the original request', () => {
    const request = 'Please prepare the project outline.'
    const evidence = evidenceFor(request, 'project budget', 0)
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'quote-not-found')
  })

  it('rejects punctuation changes', () => {
    const request = 'Deliver the first draft!'
    const evidence = evidenceFor(request, 'Deliver the first draft.', 0)
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'quote-not-found')
  })

  it('rejects whitespace changes', () => {
    const request = 'Keep the layout  clean and simple.'
    const evidence = evidenceFor(request, 'Keep the layout clean and simple.', 0)
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'quote-not-found')
  })

  it('rejects an incorrect start offset', () => {
    const request = 'The page needs a clear title.'
    const evidence = evidenceFor(request, 'clear', 0)
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'start-offset-mismatch')
  })

  it('rejects an incorrect end offset', () => {
    const request = 'The page needs a clear title.'
    const evidence = { ...evidenceFor(request, 'clear'), end: request.indexOf('clear') + 4 }
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'end-offset-mismatch')
  })

  it('rejects a negative start offset', () => {
    const request = 'Project scope'
    const evidence = { ...evidenceFor(request, 'Project'), start: -1 }
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'invalid-offsets')
  })

  it('rejects a negative end offset', () => {
    const request = 'Project scope'
    const evidence = { ...evidenceFor(request, 'Project'), end: -1 }
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'invalid-offsets')
  })

  it('rejects an end offset beyond the request length', () => {
    const request = 'Project scope'
    const evidence = { ...evidenceFor(request, 'Project'), end: request.length + 1 }
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'invalid-offsets')
  })

  it('rejects a start offset greater than the end offset', () => {
    const request = 'Project scope'
    const evidence = { ...evidenceFor(request, 'Project'), start: 8, end: 3 }
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'invalid-offsets')
  })

  it('rejects fractional offsets', () => {
    const request = 'Project scope'
    const evidence = { ...evidenceFor(request, 'Project'), start: 0.5, end: 7 }
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'invalid-offsets')
  })

  it('rejects NaN and infinite offsets', () => {
    const request = 'Project scope'
    const validEvidence = evidenceFor(request, 'Project')
    const invalidEvidence = [
      { ...validEvidence, start: Number.NaN },
      { ...validEvidence, end: Number.POSITIVE_INFINITY },
      { ...validEvidence, start: Number.NEGATIVE_INFINITY },
    ]

    for (const evidence of invalidEvidence) {
      const result = validateEvidence(evidence, request)
      assert.equal(result.valid, false)
      if (!result.valid) assert.equal(result.issues[0].code, 'invalid-offsets')
    }
  })

  it('validates the selected occurrence of repeated identical text', () => {
    const request = 'Please make the title short. Please make the title clear.'
    const quote = 'make the title'
    const firstStart = request.indexOf(quote)
    const secondStart = request.indexOf(quote, firstStart + quote.length)
    const evidence = evidenceFor(request, quote, secondStart)

    assert.deepStrictEqual(validateEvidence(evidence, request), { valid: true, evidence })
  })

  it('rejects an empty quote', () => {
    const request = 'Please keep the scope focused.'
    const evidence: Evidence = {
      quote: '',
      start: 0,
      end: 0,
      sourceReference: 'Original request, clause 1',
    }
    const result = validateEvidence(evidence, request)

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'empty-quote')
  })

  it('validates exact Unicode text using JavaScript string offsets', () => {
    const request = '🚀 The client asked for café photography.'
    const evidence = evidenceFor(request, 'café photography')

    assert.deepStrictEqual(validateEvidence(evidence, request), { valid: true, evidence })
  })

  it('validates a quote at the beginning of the request', () => {
    const request = 'Start with the overview, then add details.'
    const evidence = evidenceFor(request, 'Start with the overview')

    assert.deepStrictEqual(validateEvidence(evidence, request), { valid: true, evidence })
  })

  it('validates a quote at the end of the request', () => {
    const request = 'The client needs a summary. Include three options.'
    const evidence = evidenceFor(request, 'Include three options.')

    assert.deepStrictEqual(validateEvidence(evidence, request), { valid: true, evidence })
  })
})

function requirementFor(
  classification: 'confirmed' | 'unclear' | 'missing',
  evidence: unknown[],
) {
  return {
    id: 'requirement-1',
    description: 'Define the project scope',
    classification,
    evidence,
    reason: 'This item was included to check evidence rules.',
    editable: true,
    validation: classification === 'missing' ? 'not-applicable' : 'not-validated',
  }
}

describe('validateRequirementEvidence', () => {
  it('rejects a missing requirement that carries evidence', () => {
    const request = 'Define the project scope.'
    const requirement = requirementFor('missing', [evidenceFor(request, 'project scope')])
    const result = validateRequirementEvidence(requirement, request)

    assert.equal(result.valid, false)
    if (!result.valid) {
      assert.equal(result.issues[0].code, 'missing-requirement-has-evidence')
    }
  })

  it('accepts a missing requirement with an empty evidence array', () => {
    const result = validateRequirementEvidence(requirementFor('missing', []), '')

    assert.deepStrictEqual(result, { valid: true })
  })

  it('rejects a confirmed requirement with empty evidence', () => {
    const result = validateRequirementEvidence(requirementFor('confirmed', []), '')

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'evidence-required')
  })

  it('rejects an unclear requirement with empty evidence', () => {
    const result = validateRequirementEvidence(requirementFor('unclear', []), '')

    assert.equal(result.valid, false)
    if (!result.valid) assert.equal(result.issues[0].code, 'evidence-required')
  })

  it('accepts a confirmed requirement with valid evidence', () => {
    const request = 'Define the project scope.'
    const requirement = requirementFor('confirmed', [evidenceFor(request, 'project scope')])

    assert.deepStrictEqual(validateRequirementEvidence(requirement, request), { valid: true })
  })

  it('accepts an unclear requirement with valid evidence', () => {
    const request = 'Make the interface feel polished.'
    const requirement = requirementFor('unclear', [evidenceFor(request, 'feel polished')])

    assert.deepStrictEqual(validateRequirementEvidence(requirement, request), { valid: true })
  })

  it('rejects invalid evidence offsets inside a requirement with the evidence index', () => {
    const request = 'Define the project scope.'
    const evidence = { ...evidenceFor(request, 'project scope'), start: 0 }
    const requirement = requirementFor('confirmed', [evidence])
    const result = validateRequirementEvidence(requirement, request)

    assert.equal(result.valid, false)
    if (!result.valid) {
      assert.deepStrictEqual(result.issues, [{
        code: 'start-offset-mismatch',
        message: 'The quote exists in the original request, but not at the supplied start offset.',
        evidenceIndex: 0,
      }])
    }
  })
})
