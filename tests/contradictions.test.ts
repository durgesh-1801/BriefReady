import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { detectPotentialContradictions } from '../src/engine/contradictions.ts'
import { validateEvidence } from '../src/engine/evidenceValidator.ts'

describe('detectPotentialContradictions', () => {
  it('flags different dates for an explicitly named project deadline', () => {
    const request = 'The project deadline is June 1, 2027. The project deadline is June 15, 2027.'
    const conflicts = detectPotentialContradictions(request)

    assert.equal(conflicts.length, 1)
    assert.equal(conflicts[0]?.category, 'deadline')
    assert.equal(conflicts[0]?.humanReviewRequired, true)
    assert.equal(conflicts[0]?.first.statement, 'The project deadline is June 1, 2027.')
    assert.equal(conflicts[0]?.second.statement, ' The project deadline is June 15, 2027.')
  })

  it('flags different counts for the same explicitly named website', () => {
    const request = 'The website should have 5 pages. The website should have 7 pages.'
    const conflicts = detectPotentialContradictions(request)

    assert.equal(conflicts.length, 1)
    assert.equal(conflicts[0]?.category, 'quantity')
  })

  it('does not treat different counts for distinct scopes as contradictory', () => {
    const request = 'The website should have 5 pages. The report should have 7 pages.'

    assert.deepStrictEqual(detectPotentialContradictions(request), [])
  })

  it('does not treat distinct launch and delivery dates as conflicting', () => {
    const request = 'The launch is due by June 1, 2027. Final delivery is due by June 15, 2027.'

    assert.deepStrictEqual(detectPotentialContradictions(request), [])
  })

  it('reports exclusive website platform constraints as potential conflicts', () => {
    const request = 'The website must use WordPress. The website must use Shopify.'
    const conflicts = detectPotentialContradictions(request)

    assert.equal(conflicts.length, 1)
    assert.equal(conflicts[0]?.category, 'platform')
    assert.equal(conflicts[0]?.humanReviewRequired, true)
  })

  it('reports explicit opposing feature instructions', () => {
    const request = 'The website must include search. The website must not include search.'
    const conflicts = detectPotentialContradictions(request)

    assert.equal(conflicts.length, 1)
    assert.equal(conflicts[0]?.category, 'feature')
  })

  it('does not assume that different technology choices conflict', () => {
    const request = 'The website must use React. The website must use Stripe.'

    assert.deepStrictEqual(detectPotentialContradictions(request), [])
  })

  it('does not compare different quantities without a shared explicit scope', () => {
    const request = 'The request says 5 pages. Another note says 7 pages.'

    assert.deepStrictEqual(detectPotentialContradictions(request), [])
  })

  it('returns exact validated statement evidence with UTF-16 offsets', () => {
    const request = '🚀 The website must have 5 pages. The website must have 7 pages.'
    const conflict = detectPotentialContradictions(request)[0]

    assert.ok(conflict)
    for (const statement of [conflict.first, conflict.second]) {
      assert.equal(
        request.slice(statement.evidence.start, statement.evidence.end),
        statement.statement,
      )
      assert.deepStrictEqual(validateEvidence(statement.evidence, request), {
        valid: true,
        evidence: statement.evidence,
      })
    }
  })

  it('returns no conflicts for empty input', () => {
    assert.deepStrictEqual(detectPotentialContradictions(''), [])
  })
})
