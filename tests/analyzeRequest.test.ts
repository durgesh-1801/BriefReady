import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { validateEvidence, validateRequirementEvidence } from '../src/engine/evidenceValidator.ts'
import type { Evidence } from '../src/engine/types.ts'

describe('analyzeRequest', () => {
  it('returns a safe analysis with universal decisions for empty input', () => {
    const result = analyzeRequest('')

    assert.equal(result.projectType, 'unknown')
    assert.deepStrictEqual(result.segments, [])
    assert.deepStrictEqual(result.candidates, [])
    assert.deepStrictEqual(result.missingDecisions.map((item) => item.id), ['missing-budget', 'missing-definition-of-done'])
    assert.deepStrictEqual(result.questions.map((item) => [item.relatedDecisionId, item.priority]), [
      ['budget', 'should'],
      ['definition-of-done', 'must'],
    ])
    assert.deepStrictEqual(result.readiness, {
      addressedDecisions: 0,
      applicableDecisions: 2,
      percentage: 0,
    })
  })

  it('integrates a website request and identifies absent decisions', () => {
    const result = analyzeRequest('Build a website with 5 pages and a contact form.')

    assert.equal(result.projectType, 'website')
    assert.ok(result.segments.length > 0)
    assert.ok(result.confirmedRequirements.some((item) => item.description === '5 pages'))
    assert.ok(result.confirmedRequirements.some((item) => item.description === 'contact form'))
    assert.ok(result.missingDecisions.some((item) => item.description === 'Budget'))
    assert.ok(result.questions.some((item) => item.relatedDecisionId === 'budget'))
  })

  it('integrates a mobile application request', () => {
    const result = analyzeRequest('Build a mobile application for Android and iOS with authentication.')

    assert.equal(result.projectType, 'mobile-application')
    assert.ok(result.confirmedRequirements.some((item) => item.description === 'Android'))
    assert.ok(result.confirmedRequirements.some((item) => item.description === 'iOS'))
    assert.ok(result.confirmedRequirements.some((item) => item.description === 'authentication'))
  })

  it('integrates a dashboard request', () => {
    const result = analyzeRequest('Build an internal dashboard with search and 4 filters.')

    assert.equal(result.projectType, 'web-application')
    assert.ok(result.confirmedRequirements.some((item) => item.description === 'dashboard'))
    assert.ok(result.confirmedRequirements.some((item) => item.description === 'search'))
    assert.ok(result.confirmedRequirements.some((item) => item.description === '4 filters'))
  })

  it('reports a well-specified website with high readiness and no unresolved checklist decisions', () => {
    const request = [
      'Build a website with 5 pages, a contact form, and React.',
      'The domain name is example.com and the responsive design specifications are mobile-friendly pages.',
      'The client will provide content and images.',
      'The project deadline is June 1, 2027.',
      'Budget is $5,000. Acceptance criteria are delivery of all 5 pages.',
    ].join(' ')
    const result = analyzeRequest(request)

    assert.equal(result.projectType, 'website')
    assert.ok(result.readiness.percentage > 50)
    assert.ok(result.confirmedRequirements.length > 0)
    assert.ok(result.validationIssues.length === 0)
  })

  it('keeps vague wording unclear with the original phrase and exact evidence', () => {
    const request = 'The website should look modern and feel fast.'
    const result = analyzeRequest(request)
    const vague = result.unclearRequirements.filter((item) => ['modern', 'fast'].includes(item.description))

    assert.equal(vague.length, 2)
    for (const requirement of vague) {
      assert.equal(requirement.classification, 'unclear')
      assert.equal(request.slice(requirement.evidence[0].start, requirement.evidence[0].end), requirement.description)
    }
    assert.ok(result.questions.some((question) => question.relatedDecisionId === 'design-brand'))
  })

  it('returns missing decisions with empty evidence only', () => {
    const result = analyzeRequest('We need a website.')

    assert.ok(result.missingDecisions.length > 0)
    for (const missing of result.missingDecisions) {
      assert.equal(missing.classification, 'missing')
      assert.deepStrictEqual(missing.evidence, [])
    }
  })

  it('keeps conflicting requirements unclear and preserves both source statements', () => {
    const request = 'The website should have 5 pages. The website should have 7 pages.'
    const result = analyzeRequest(request)
    const quantityConflicts = result.contradictions.filter((item) => item.category === 'quantity')

    assert.equal(quantityConflicts.length, 1)
    assert.ok(result.unclearRequirements.some((item) => item.description === '5 pages'))
    assert.ok(result.unclearRequirements.some((item) => item.description === '7 pages'))
    assert.ok(result.questions.some((item) => item.evidenceReferences.length === 2))
    for (const contradiction of quantityConflicts) {
      assert.equal(request.slice(contradiction.first.evidence.start, contradiction.first.evidence.end), contradiction.first.statement)
      assert.equal(request.slice(contradiction.second.evidence.start, contradiction.second.evidence.end), contradiction.second.statement)
    }
  })

  it('preserves exact evidence offsets through the full pipeline', () => {
    const request = 'ðŸš€ Build a cafÃ© website using React with 4 pages.'
    const result = analyzeRequest(request)

    assert.equal(result.originalRequest, request)
    for (const requirement of [...result.confirmedRequirements, ...result.unclearRequirements]) {
      for (const evidence of requirement.evidence) {
        assert.equal(request.slice(evidence.start, evidence.end), evidence.quote)
        assert.equal(validateEvidence(evidence, request).valid, true)
      }
    }
  })

  it('rejects tampered evidence rather than accepting approximate text as a claim', () => {
    const request = 'The website needs 5 pages.'
    const badEvidence: Evidence = {
      quote: '5 pages!',
      start: request.indexOf('5 pages'),
      end: request.indexOf('5 pages') + '5 pages!'.length,
      sourceReference: 'segment-1',
    }
    const result = analyzeRequest(request)
    const rejected = validateEvidence(badEvidence, request)

    assert.equal(rejected.valid, false)
    assert.ok(result.confirmedRequirements.some((item) => item.description === '5 pages'))
    assert.ok(result.confirmedRequirements.every((item) => item.evidence.every((evidence) => validateEvidence(evidence, request).valid)))
  })

  it('does not duplicate repeated extracted requirements', () => {
    const result = analyzeRequest('Add search. Add search.')
    const searches = result.requirements.filter((item) => item.description === 'search')

    assert.equal(searches.length, 1)
  })

  it('safely handles an unknown project type while retaining universal budget and done decisions', () => {
    const result = analyzeRequest('Can you make this better?')

    assert.equal(result.projectType, 'unknown')
    assert.deepStrictEqual(result.checklistDecisions.map((decision) => decision.key), ['budget', 'definition-of-done'])
    assert.deepStrictEqual(result.missingDecisions.map((decision) => decision.id), ['missing-budget', 'missing-definition-of-done'])
    assert.deepStrictEqual(result.questions.map((question) => [question.relatedDecisionId, question.priority]), [
      ['budget', 'should'],
      ['definition-of-done', 'must'],
    ])
    assert.deepStrictEqual(result.readiness, {
      addressedDecisions: 0,
      applicableDecisions: 2,
      percentage: 0,
    })
  })

  it('calculates readiness only from clearly addressed applicable decisions', () => {
    const request = 'Build a website with 5 pages. The design should be modern.'
    const result = analyzeRequest(request)
    const expectedAddressed = result.checklistDecisions.filter((item) => item.status === 'addressed-clearly').length

    assert.equal(result.readiness.addressedDecisions, expectedAddressed)
    assert.equal(result.readiness.applicableDecisions, result.checklistDecisions.length)
    assert.equal(result.readiness.percentage, Math.round(expectedAddressed / result.checklistDecisions.length * 100))
  })

  it('emits no claim for source wording that the extractor cannot support', () => {
    const result = analyzeRequest('Customers browse products and order coffee at the shop.')

    assert.deepStrictEqual(result.candidates, [])
    assert.deepStrictEqual(result.confirmedRequirements, [])
    assert.deepStrictEqual(result.unclearRequirements, [])
    assert.deepStrictEqual(result.missingDecisions.map((item) => item.id), ['missing-budget', 'missing-definition-of-done'])
  })

  it('keeps every final classification valid under runtime evidence invariants', () => {
    const request = 'Build a website with 5 pages. The website should look modern. The website should have 7 pages.'
    const result = analyzeRequest(request)

    for (const requirement of result.confirmedRequirements) {
      assert.equal(requirement.classification, 'confirmed')
      assert.deepStrictEqual(validateRequirementEvidence(requirement, request), { valid: true })
    }
    for (const requirement of result.unclearRequirements) {
      assert.equal(requirement.classification, 'unclear')
      assert.deepStrictEqual(validateRequirementEvidence(requirement, request), { valid: true })
    }
    for (const requirement of result.missingDecisions) {
      assert.equal(requirement.classification, 'missing')
      assert.deepStrictEqual(requirement.evidence, [])
      assert.deepStrictEqual(validateRequirementEvidence(requirement, request), { valid: true })
    }
  })
})
