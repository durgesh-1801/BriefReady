import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { extractBudgetExpressions } from '../src/engine/budget.ts'
import { areNormalizedDatesEqual, normalizeDateExpression } from '../src/engine/dateNormalization.ts'
import { detectPotentialContradictions } from '../src/engine/contradictions.ts'
import { validateEvidence } from '../src/engine/evidenceValidator.ts'
import { extractCandidates } from '../src/engine/extractors.ts'
import { segmentRequest } from '../src/engine/segmenter.ts'
import { initialWorkspaceState, workspaceReducer } from '../src/utils/workspaceState.ts'
import type { ClientClarification } from '../src/engine/types.ts'

describe('Phase 1: context-aware requirement analysis', () => {
  describe('domain profiles and project type override', () => {
    it('adds domain-specific checklist items only when a non-general domainProfile is provided', () => {
      const base = analyzeRequest('Build a website for our shop.')
      const general = analyzeRequest('Build a website for our shop.', { domainProfile: 'general' })
      const ecommerce = analyzeRequest('Build a website for our shop.', { domainProfile: 'ecommerce' })
      const saas = analyzeRequest('Build a web app for teams.', { domainProfile: 'saas' })
      const portfolio = analyzeRequest('Build a website for my work.', { domainProfile: 'portfolio' })
      const event = analyzeRequest('Build a landing page for our conference.', { domainProfile: 'event' })

      const keys = (result: ReturnType<typeof analyzeRequest>) => result.checklistDecisions.map((d) => d.key)

      assert.deepStrictEqual(keys(base), keys(general))
      assert.ok(!keys(base).includes('shipping-tax'))
      assert.ok(!keys(base).includes('auth-tenancy'))
      assert.ok(!keys(base).includes('media-assets'))
      assert.ok(!keys(base).includes('capacity-rsvp'))

      assert.ok(keys(ecommerce).includes('payment-gateway-methods'))
      assert.ok(keys(ecommerce).includes('catalog-inventory'))
      assert.ok(keys(ecommerce).includes('shipping-tax'))
      assert.ok(keys(ecommerce).includes('order-returns-policy'))
      assert.ok(!keys(ecommerce).includes('sla-uptime'))

      assert.ok(keys(saas).includes('auth-tenancy'))
      assert.ok(keys(saas).includes('billing-plans'))
      assert.ok(keys(saas).includes('onboarding-roles'))
      assert.ok(keys(saas).includes('sla-uptime'))
      assert.ok(!keys(saas).includes('shipping-tax'))

      assert.ok(keys(portfolio).includes('project-showcase-structure'))
      assert.ok(keys(portfolio).includes('media-assets'))
      assert.ok(keys(portfolio).includes('contact-inquiry'))
      assert.ok(keys(portfolio).includes('cms-updates'))

      assert.ok(keys(event).includes('event-date-venue'))
      assert.ok(keys(event).includes('registration-ticketing'))
      assert.ok(keys(event).includes('capacity-rsvp'))
      assert.ok(keys(event).includes('schedule-speakers'))
    })

    it('respects projectTypeOverride while retaining detectedProjectType', () => {
      const result = analyzeRequest('Build a simple portal for internal teams.', {
        projectTypeOverride: 'web-application',
        domainProfile: 'saas',
      })

      assert.equal(result.detectedProjectType, 'unknown')
      assert.equal(result.projectType, 'web-application')
      assert.ok(result.checklistDecisions.some((d) => d.key === 'user-roles-permissions'))
      assert.ok(result.checklistDecisions.some((d) => d.key === 'auth-tenancy'))
    })
  })

  describe('currency parsing (INR, ₹, lakhs, crores, USD, GBP, EUR)', () => {
    it('extracts explicit INR, ₹, lakh, crore, and international budgets with exact validated quotes', () => {
      const samples = [
        { text: 'Our budget is ₹15-20L for the website.', currency: 'INR', min: 1_500_000, max: 2_000_000, quote: '₹15-20L' },
        { text: 'Budget: INR 5 lakhs.', currency: 'INR', min: 500_000, max: 500_000, quote: 'INR 5 lakhs' },
        { text: 'Total budget is 1.5 crores.', currency: 'INR', min: 15_000_000, max: 15_000_000, quote: '1.5 crores' },
        { text: 'Budget is Rs. 75,000.', currency: 'INR', min: 75_000, max: 75_000, quote: 'Rs. 75,000' },
        { text: 'Budget is $10,000.', currency: 'USD', min: 10_000, max: 10_000, quote: '$10,000' },
        { text: 'Budget is £8,500.', currency: 'GBP', min: 8_500, max: 8_500, quote: '£8,500' },
        { text: 'Budget is €12k.', currency: 'EUR', min: 12_000, max: 12_000, quote: '€12k' },
      ] as const

      for (const sample of samples) {
        const segments = segmentRequest(sample.text)
        const budgets = extractBudgetExpressions(sample.text, segments)
        assert.equal(budgets.length, 1, `Expected 1 budget for: ${sample.text}`)
        assert.equal(budgets[0]?.currency, sample.currency)
        assert.equal(budgets[0]?.currencySource, 'explicit')
        assert.equal(budgets[0]?.minAmount, sample.min)
        assert.equal(budgets[0]?.maxAmount, sample.max)
        assert.equal(budgets[0]?.evidence.quote, sample.quote)
        assert.equal(validateEvidence(budgets[0]!.evidence, sample.text).valid, true)

        const result = analyzeRequest(sample.text)
        const budgetDecision = result.checklistDecisions.find((d) => d.key === 'budget')
        assert.equal(budgetDecision?.status, 'addressed-clearly', `Expected clear budget decision for: ${sample.text}`)
      }
    })

    it('keeps bare numeric budgets unclear when only context currencyHint is provided', () => {
      const request = 'Build a website. Budget is 250000.'
      const withoutHint = analyzeRequest(request)
      const withHint = analyzeRequest(request, { currencyHint: 'INR' })

      assert.equal(withoutHint.budgetExpressions.length, 0)
      assert.equal(withHint.budgetExpressions.length, 1)
      assert.equal(withHint.budgetExpressions[0]?.currency, 'INR')
      assert.equal(withHint.budgetExpressions[0]?.currencySource, 'context-hint')

      const budgetDecision = withHint.checklistDecisions.find((d) => d.key === 'budget')
      assert.equal(budgetDecision?.status, 'mentioned-but-unclear')
      assert.ok(withHint.contextWarnings.some((warning) => warning.includes('INR context hint')))
      assert.ok(!withHint.confirmedRequirements.some((req) => req.description === '250000'))
    })
  })

  describe('technology extraction and implied dependencies', () => {
    it('recognizes Razorpay, UPI, Vercel, Netlify, and Cloudflare with validated quotes', () => {
      const request = 'Build an online store with Razorpay and UPI checkout, deployed on Vercel, Netlify, and Cloudflare.'
      const candidates = extractCandidates(request)
      const features = candidates.filter((c) => c.category === 'feature').map((c) => c.statement)
      const platforms = candidates.filter((c) => c.category === 'platform').map((c) => c.statement)

      assert.ok(features.includes('Razorpay'))
      assert.ok(features.includes('UPI'))
      assert.ok(platforms.includes('Vercel'))
      assert.ok(platforms.includes('Netlify'))
      assert.ok(platforms.includes('Cloudflare'))

      for (const candidate of candidates) {
        assert.equal(validateEvidence(candidate.evidence, request).valid, true)
      }

      const result = analyzeRequest(request, { domainProfile: 'ecommerce' })
      assert.equal(result.checklistDecisions.find((d) => d.key === 'domain-hosting')?.status, 'addressed-clearly')
      assert.equal(result.checklistDecisions.find((d) => d.key === 'payment-gateway-methods')?.status, 'addressed-clearly')
      assert.ok(result.impliedDependencies.some((dep) => dep.id === 'implied-payment-ops' && dep.reviewAidOnly))
      assert.ok(result.impliedDependencies.some((dep) => dep.id === 'implied-hosting-access' && dep.reviewAidOnly))
      // Implied dependencies must never be promoted into confirmed requirements.
      assert.ok(!result.confirmedRequirements.some((req) => /merchant account|dns access/iu.test(req.description)))
    })
  })

  describe('date normalization and contradictions', () => {
    it('normalizes equivalent calendar formats and rejects invalid calendar dates', () => {
      const iso = normalizeDateExpression('2027-06-01')
      const us = normalizeDateExpression('June 1, 2027')
      const uk = normalizeDateExpression('1st June 2027')
      const ambiguousSlash = normalizeDateExpression('01/06/2027')
      const unambiguousSlash = normalizeDateExpression('15/06/2027')
      const partialA = normalizeDateExpression('30 Jan')
      const partialB = normalizeDateExpression('Jan 30')

      assert.equal(iso?.isoKey, '2027-06-01')
      assert.equal(us?.isoKey, '2027-06-01')
      assert.equal(uk?.isoKey, '2027-06-01')
      assert.equal(ambiguousSlash?.kind, 'ambiguous-slash')
      assert.equal(unambiguousSlash?.isoKey, '2027-06-15')
      assert.equal(areNormalizedDatesEqual(iso!, us!), true)
      assert.equal(areNormalizedDatesEqual(us!, uk!), true)
      assert.equal(areNormalizedDatesEqual(iso!, ambiguousSlash!), undefined)
      assert.equal(areNormalizedDatesEqual(iso!, unambiguousSlash!), false)
      assert.equal(areNormalizedDatesEqual(partialA!, partialB!), true)
      assert.equal(normalizeDateExpression('2027-02-30'), undefined)
      assert.equal(normalizeDateExpression('April 31, 2027'), undefined)
    })

    it('does not false-positive when two deadlines use different formats for the same date', () => {
      const sameDate = 'The project deadline is June 1, 2027. The project deadline is 2027-06-01.'
      assert.deepStrictEqual(detectPotentialContradictions(sameDate), [])

      const differentDates = 'The project deadline is June 1, 2027. The project deadline is 15/06/2027.'
      const conflicts = detectPotentialContradictions(differentDates)
      assert.equal(conflicts.length, 1)
      assert.equal(conflicts[0]?.category, 'deadline')
      assert.ok(conflicts[0]?.explanation.includes('2027-06-01'))
      assert.ok(conflicts[0]?.explanation.includes('2027-06-15'))
    })

    it('flags non-overlapping budgets and ignores overlapping ranges', () => {
      const overlapping = 'Budget is ₹15-20L. The budget cap is INR 18 lakhs.'
      assert.deepStrictEqual(detectPotentialContradictions(overlapping), [])

      const conflicting = 'Budget is ₹10 lakhs. Budget is ₹25 lakhs.'
      const conflicts = detectPotentialContradictions(conflicting)
      assert.equal(conflicts.length, 1)
      assert.equal(conflicts[0]?.category, 'budget')
      assert.equal(conflicts[0]?.humanReviewRequired, true)

      const result = analyzeRequest(conflicting)
      assert.equal(result.checklistDecisions.find((d) => d.key === 'budget')?.status, 'potentially-conflicting')
      assert.ok(result.questions.some((q) => q.relatedDecisionId === 'budget'))
    })
  })

  describe('clarifications, provenance, backward compatibility, and stale state', () => {
    it('keeps clarification answers separate from originalRequest and updates dual readiness honestly', () => {
      const request = 'Build a modern website quickly.'
      const initial = analyzeRequest(request)
      const budgetQuestion = initial.questions.find((q) => q.relatedDecisionId === 'budget')
      assert.ok(budgetQuestion)

      const clarification: ClientClarification = {
        questionId: budgetQuestion.id,
        relatedDecisionId: 'budget',
        answer: 'Confirmed budget is ₹15 lakhs.',
        author: 'Rohan (Client)',
        timestamp: '2026-12-27T12:00:00.000Z',
      }

      const withClarification = analyzeRequest(request, { clarifications: [clarification] })
      assert.equal(withClarification.originalRequest, request)
      assert.equal(withClarification.readiness.percentage, initial.readiness.percentage)
      assert.ok(withClarification.clarificationReadiness.addressedDecisions > withClarification.readiness.addressedDecisions)
      assert.ok(withClarification.clarificationReadiness.percentage > withClarification.readiness.percentage)
      assert.deepStrictEqual(withClarification.clarifications, [clarification])
      assert.ok(!withClarification.confirmedRequirements.some((req) => req.description.includes('₹15 lakhs')))
      assert.deepStrictEqual(withClarification.validationIssues, [])

      // Every confirmed/unclear requirement still validates strictly against originalRequest.
      for (const requirement of [...withClarification.confirmedRequirements, ...withClarification.unclearRequirements]) {
        for (const evidence of requirement.evidence) {
          assert.equal(validateEvidence(evidence, request).valid, true)
        }
      }
    })

    it('marks analysis stale when request or context changes and clears stale state on re-analysis', () => {
      const initialRequest = 'Build a website with 5 pages.'
      const result = analyzeRequest(initialRequest)
      let state = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
      assert.equal(state.analysisStale, false)

      state = workspaceReducer(state, { type: 'request-changed', request: 'Build a website with 8 pages.' })
      assert.equal(state.analysisStale, true)

      state = workspaceReducer(state, { type: 'request-changed', request: initialRequest })
      assert.equal(state.analysisStale, false)

      state = workspaceReducer(state, { type: 'context-changed', context: { domainProfile: 'ecommerce' } })
      assert.equal(state.analysisStale, true)

      const updatedResult = analyzeRequest(initialRequest, { domainProfile: 'ecommerce' })
      state = workspaceReducer(state, { type: 'analysis-succeeded', result: updatedResult })
      assert.equal(state.analysisStale, false)

      const budgetQuestion = state.result!.questions.find((q) => q.relatedDecisionId === 'budget')
      assert.ok(budgetQuestion)
      state = workspaceReducer(state, {
        type: 'clarification-recorded',
        clarification: {
          questionId: budgetQuestion.id,
          relatedDecisionId: 'budget',
          answer: 'Budget is INR 8 lakhs.',
          author: 'Client',
          timestamp: '2026-12-27T12:05:00.000Z',
        },
      })
      assert.equal(state.clarifications.length, 1)
      assert.equal(state.result!.readiness.percentage, updatedResult.readiness.percentage)
      assert.ok(state.result!.clarificationReadiness.percentage > state.result!.readiness.percentage)
      assert.equal(state.result!.originalRequest, initialRequest)

      state = workspaceReducer(state, { type: 'clarification-removed', questionId: budgetQuestion.id })
      assert.equal(state.clarifications.length, 0)
      assert.equal(state.result!.clarificationReadiness.percentage, state.result!.readiness.percentage)

      state = workspaceReducer(state, { type: 'sample-selected', request: 'Build an app.' })
      assert.equal(state.analysisStale, false)
      assert.equal(state.clarifications.length, 0)
    })

    it('preserves full backward compatibility for analyzeRequest(text)', () => {
      const result = analyzeRequest('Build a website with 5 pages and a contact form.')
      assert.equal(result.projectType, 'website')
      assert.equal(result.detectedProjectType, 'website')
      assert.deepStrictEqual(result.clarifications, [])
      assert.equal(result.clarificationReadiness.percentage, result.readiness.percentage)
      assert.deepStrictEqual(result.validationIssues, [])
    })
  })
})
