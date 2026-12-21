import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { extractCandidates } from '../src/engine/extractors.ts'
import { validateEvidence } from '../src/engine/evidenceValidator.ts'
import type { ExtractionCategory } from '../src/engine/extractors.ts'

function candidatesIn(category: ExtractionCategory, request: string) {
  return extractCandidates(request).filter((candidate) => candidate.category === category)
}

describe('extractCandidates', () => {
  it('extracts explicitly named deliverables', () => {
    const candidates = candidatesIn('deliverable', 'We need a landing page and a mobile app.')

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), [
      'landing page',
      'mobile app',
    ])
  })

  it('extracts explicitly named features', () => {
    const candidates = candidatesIn(
      'feature',
      'Add a contact form, search, and payment integration.',
    )

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), [
      'contact form',
      'search',
      'payment integration',
    ])
  })

  it('extracts stated quantities without adding surrounding claims', () => {
    const candidates = candidatesIn('quantity', 'The brief is for 8 pages and two revisions.')

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), [
      '8 pages',
      'two revisions',
    ])
  })

  it('extracts exact date and relative timeline wording', () => {
    const candidates = candidatesIn(
      'timeline',
      'Launch by June 12, 2027; delivery in three weeks.',
    )

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), [
      'by June 12, 2027',
      'in three weeks',
    ])
  })

  it('extracts explicitly named platforms and technologies', () => {
    const candidates = candidatesIn('platform', 'Use React and Stripe for the project.')

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), [
      'React',
      'Stripe',
    ])
  })

  it('extracts stated client and developer responsibilities', () => {
    const request = 'The client will provide copy. The developer must implement the API.'
    const candidates = candidatesIn('responsibility', request)

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), [
      'The client will provide copy.',
      'The developer must implement the API.',
    ])
  })

  it('preserves distinct categories from one sentence', () => {
    const candidates = extractCandidates('Create a dashboard with search and 6 filters.')

    assert.deepStrictEqual(candidates.map((candidate) => [candidate.category, candidate.statement]), [
      ['deliverable', 'dashboard'],
      ['feature', 'search'],
      ['quantity', '6 filters'],
    ])
  })

  it('extracts explicit details from multiple sentences', () => {
    const candidates = extractCandidates('Build a landing page. Add a contact form.')

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), [
      'landing page',
      'contact form',
    ])
  })

  it('deduplicates repeated mentions of the same category and wording', () => {
    const candidates = candidatesIn('feature', 'Add search. Add search.')

    assert.equal(candidates.length, 1)
    assert.equal(candidates[0]?.statement, 'search')
  })

  it('returns only evidence that validates against the original request', () => {
    const request = '🚀 Create a café website and use React.'
    const candidates = extractCandidates(request)

    assert.ok(candidates.length > 0)
    for (const candidate of candidates) {
      assert.equal(request.slice(candidate.evidence.start, candidate.evidence.end), candidate.statement)
      assert.deepStrictEqual(validateEvidence(candidate.evidence, request), {
        valid: true,
        evidence: candidate.evidence,
      })
      assert.equal('classification' in candidate, false)
    }
  })

  it('does not extract unsupported vague wording', () => {
    assert.deepStrictEqual(extractCandidates('Make it modern, polished, and intuitive.'), [])
  })

  it('does not extract requirements from implied project context', () => {
    assert.deepStrictEqual(
      extractCandidates('Customers browse products and order coffee at the shop.'),
      [],
    )
  })

  it('skips negated features without suppressing a separate explicit feature', () => {
    const candidates = candidatesIn(
      'feature',
      'Do not add a contact form, but include search.',
    )

    assert.deepStrictEqual(candidates.map((candidate) => candidate.statement), ['search'])
  })

  it('returns no candidates for empty input', () => {
    assert.deepStrictEqual(extractCandidates(''), [])
  })
})
