import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  detectProjectType,
  evaluateChecklistDecisions,
  type ProjectType,
} from '../src/engine/checklists.ts'
import { detectPotentialContradictions } from '../src/engine/contradictions.ts'
import { extractCandidates } from '../src/engine/extractors.ts'
import { validateEvidence } from '../src/engine/evidenceValidator.ts'
import { detectVagueTerms } from '../src/engine/vagueTerms.ts'

function evaluate(request: string, projectType: ProjectType = detectProjectType(request)) {
  return evaluateChecklistDecisions(
    request,
    projectType,
    extractCandidates(request),
    detectVagueTerms(request),
    detectPotentialContradictions(request),
  )
}

describe('detectProjectType', () => {
  it('detects a website project', () => {
    assert.equal(detectProjectType('We need a website.'), 'website')
  })

  it('detects a mobile application project', () => {
    assert.equal(detectProjectType('Build a mobile application for Android.'), 'mobile-application')
  })

  it('detects a web application or dashboard project', () => {
    assert.equal(detectProjectType('Build an internal dashboard.'), 'web-application')
  })

  it('uses the general software fallback for explicit software wording', () => {
    assert.equal(detectProjectType('This is a software project for inventory management.'), 'general-software')
  })

  it('returns unknown when the request does not identify a project type', () => {
    assert.equal(detectProjectType('Can you make this better?'), 'unknown')
  })

  it('uses a conservative general fallback for mixed explicit project types', () => {
    assert.equal(detectProjectType('We need a website and a mobile app.'), 'general-software')
  })
})

describe('evaluateChecklistDecisions', () => {
  it('selects project-specific checklist templates', () => {
    assert.ok(evaluate('We need a website.').some((decision) => decision.key === 'domain-hosting'))
    assert.ok(evaluate('Build a mobile application for iOS.').some((decision) => decision.key === 'target-platforms'))
    assert.ok(evaluate('Build a web application dashboard.').some((decision) => decision.key === 'core-workflows'))
    assert.ok(evaluate('Build a software system.').some((decision) => decision.key === 'acceptance-criteria'))
  })

  it('marks a clearly stated page count as addressed', () => {
    const decision = evaluate('The website needs 5 pages.').find((item) => item.key === 'pages-and-count')

    assert.equal(decision?.status, 'addressed-clearly')
    assert.equal(decision?.evidence[0]?.quote, '5 pages')
  })

  it('keeps vague but mentioned design decisions unclear instead of missing', () => {
    const decision = evaluate('The website should look modern.').find((item) => item.key === 'design-brand')

    assert.equal(decision?.status, 'mentioned-but-unclear')
    assert.equal(decision?.evidence[0]?.quote, 'modern')
  })

  it('keeps a relative timeline mention unclear instead of missing', () => {
    const decision = evaluate('The website should launch ASAP.').find((item) => item.key === 'timeline-milestones')

    assert.equal(decision?.status, 'mentioned-but-unclear')
    assert.ok(decision?.evidence.some((item) => item.quote === 'ASAP'))
  })

  it('marks an unmentioned decision missing without attaching evidence', () => {
    const decision = evaluate('We need a website.').find((item) => item.key === 'budget')

    assert.equal(decision?.status, 'missing')
    if (decision?.status === 'missing') assert.deepStrictEqual(decision.evidence, [])
  })

  it('marks a deadline checklist decision potentially conflicting', () => {
    const request = 'The website project deadline is June 1, 2027. The website project deadline is June 15, 2027.'
    const decision = evaluate(request).find((item) => item.key === 'timeline-milestones')

    assert.equal(decision?.status, 'potentially-conflicting')
    assert.ok(decision?.explanation.includes('human review'))
  })

  it('does not mark an evidenced content ownership decision missing', () => {
    const decision = evaluate('The client will provide content for the website.')
      .find((item) => item.key === 'content-ownership')

    assert.equal(decision?.status, 'addressed-clearly')
    assert.ok(decision?.evidence.some((item) => item.quote.includes('client will provide content')))
  })

  it('does not treat a user quantity as clearly defining user roles', () => {
    const decision = evaluate('Build a mobile app for 10 users.', 'mobile-application')
      .find((item) => item.key === 'user-roles')

    assert.equal(decision?.status, 'mentioned-but-unclear')
  })

  it('does not emit duplicate decisions for repeated matching evidence', () => {
    const decisions = evaluate('The website needs 5 pages. It also needs 5 pages.')
    const pageDecisions = decisions.filter((item) => item.key === 'pages-and-count')

    assert.equal(pageDecisions.length, 1)
    assert.equal(pageDecisions[0]?.status, 'addressed-clearly')
  })

  it('returns no decisions for empty input and keeps universal unknown-project decisions', () => {
    assert.deepStrictEqual(evaluate('').map((decision) => decision.key), ['budget', 'definition-of-done'])
    const unknownDecisions = evaluate('A general request with no project type.', 'unknown')
    assert.deepStrictEqual(unknownDecisions.map((decision) => decision.key), ['budget', 'definition-of-done'])
    assert.ok(unknownDecisions.every((decision) => decision.status === 'missing'))
  })

  it('allows callers to configure and select checklist templates', () => {
    const decisions = evaluateChecklistDecisions(
      'The website needs 5 pages.',
      'website',
      extractCandidates('The website needs 5 pages.'),
      [],
      [],
      {
        website: [
          { key: 'custom', label: 'Custom check', candidateCategories: ['quantity'], candidateKeywords: ['page'] },
          { key: 'custom', label: 'Duplicate key', mentionPatterns: [/\bpages?\b/iu] },
        ],
      },
    )

    assert.equal(decisions.length, 1)
    assert.equal(decisions[0]?.status, 'addressed-clearly')
  })

  it('validates every evidence item returned for a decision', () => {
    const request = 'The website needs 5 pages and should look modern.'
    const decisions = evaluate(request)

    for (const decision of decisions) {
      for (const evidence of decision.evidence) {
        assert.equal(validateEvidence(evidence, request).valid, true)
      }
    }
  })
})
