import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { detectVagueTerms } from '../src/engine/vagueTerms.ts'
import { validateEvidence } from '../src/engine/evidenceValidator.ts'
import type { VagueTermCategory } from '../src/engine/vagueTerms.ts'

function phrasesIn(category: VagueTermCategory, request: string) {
  return detectVagueTerms(request).filter((detection) => detection.category === category)
}

describe('detectVagueTerms', () => {
  it('detects subjective style phrases in design context', () => {
    const detections = phrasesIn('subjective-style', 'Make the landing page modern and clean.')

    assert.deepStrictEqual(detections.map((item) => item.phrase), ['modern', 'clean'])
  })

  it('detects relative quantities without broad standalone word matches', () => {
    const detections = phrasesIn('relative-quantity', 'We need several pages and a few images.')

    assert.deepStrictEqual(detections.map((item) => item.phrase), ['several pages', 'a few images'])
    assert.deepStrictEqual(phrasesIn('relative-quantity', 'Some people visited a small town.'), [])
  })

  it('detects relative timing with context', () => {
    const detections = phrasesIn('relative-time', 'The site should launch ASAP and ship quickly.')

    assert.deepStrictEqual(detections.map((item) => item.phrase), ['ASAP', 'quickly'])
  })

  it('detects quality expectations in product context', () => {
    const detections = phrasesIn(
      'quality-expectation',
      'The website should be fast, secure, scalable, user-friendly, and high quality.',
    )

    assert.deepStrictEqual(detections.map((item) => item.phrase), [
      'fast',
      'secure',
      'scalable',
      'user-friendly',
      'high quality',
    ])
  })

  it('detects named brand and product references', () => {
    const detections = phrasesIn(
      'ambiguous-reference',
      'Make the checkout like Shopify and inspired by Airbnb.',
    )

    assert.deepStrictEqual(detections.map((item) => item.phrase), [
      'like Shopify',
      'inspired by Airbnb',
    ])
  })

  it('detects open commitments', () => {
    const detections = phrasesIn(
      'open-commitment',
      'Offer a flexible budget and handle updates as needed, whatever works, with unlimited revisions.',
    )

    assert.deepStrictEqual(detections.map((item) => item.phrase), [
      'flexible budget',
      'as needed',
      'whatever works',
      'unlimited revisions',
    ])
  })

  it('handles case variations while respecting word boundaries', () => {
    const detections = detectVagueTerms('The website should be MODERN. Do not modernize it.')

    assert.deepStrictEqual(detections.map((item) => item.phrase), ['MODERN'])
  })

  it('detects style and quality terms when they modify an explicit design target', () => {
    const request = 'A simple design and a professional style for a beautiful website.'
    const detections = phrasesIn('subjective-style', request)

    assert.deepStrictEqual(detections.map((item) => item.phrase), [
      'simple',
      'professional',
      'beautiful',
    ])
  })

  it('detects a vague quality term even when the request negates it', () => {
    const detections = phrasesIn('quality-expectation', 'The site should not be fast.')

    assert.deepStrictEqual(detections.map((item) => item.phrase), ['fast'])
  })

  it('returns exact offsets and validated evidence after Unicode text', () => {
    const request = '🚀 The café site should feel beautiful.'
    const detection = phrasesIn('subjective-style', request)[0]

    assert.ok(detection)
    assert.equal(request.slice(detection.start, detection.end), 'beautiful')
    assert.deepStrictEqual(detection.validation, validateEvidence(detection.evidence, request))
    assert.equal(detection.segmentId, 'segment-1')
    assert.match(detection.reason, /without a measurable reference/u)
  })

  it('returns separate source detections for repeated phrases', () => {
    const detections = phrasesIn('subjective-style', 'The site should look modern. Keep the app modern.')

    assert.equal(detections.length, 2)
    assert.notEqual(detections[0]?.start, detections[1]?.start)
    assert.deepStrictEqual(detections.map((item) => item.phrase), ['modern', 'modern'])
  })

  it('does not treat unrelated uses of timing and quality words as vague requirements', () => {
    assert.deepStrictEqual(detectVagueTerms('ASAP Rocky opened a fast-food shop soon after.'), [])
    assert.deepStrictEqual(detectVagueTerms('A fast runner visited the website.'), [])
    assert.deepStrictEqual(detectVagueTerms('Clean up the website before launch.'), [])
  })

  it('returns no detections for empty input', () => {
    assert.deepStrictEqual(detectVagueTerms(''), [])
  })
})
