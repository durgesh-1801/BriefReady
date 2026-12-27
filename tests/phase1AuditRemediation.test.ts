import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  analyzeRequest,
  MAX_CLARIFICATION_ANSWER_LENGTH,
  MAX_CLARIFICATION_AUTHOR_LENGTH,
  normalizeClarifications,
} from '../src/engine/analyzeRequest.ts'
import { extractBudgetExpressions } from '../src/engine/budget.ts'
import { detectPotentialContradictions } from '../src/engine/contradictions.ts'
import { areNormalizedDatesEqual, normalizeDateExpression } from '../src/engine/dateNormalization.ts'
import { validateEvidence } from '../src/engine/evidenceValidator.ts'
import { segmentRequest } from '../src/engine/segmenter.ts'
import { createEditableBrief, createGeneratedBrief } from '../src/utils/briefDocument.ts'
import { createDeliverablesChecklist } from '../src/utils/deliverablesChecklist.ts'
import { formatReadableTimestamp } from '../src/utils/formatTimestamp.ts'
import { createQuestionWorkspace } from '../src/utils/questionWorkspace.ts'
import { formatAllWorkspaceMarkdown } from '../src/utils/workspaceExport.ts'
import { initialWorkspaceState, workspaceReducer } from '../src/utils/workspaceState.ts'
import type { ClientClarification } from '../src/engine/types.ts'

describe('Phase 1.1 audit remediation regressions', () => {
  describe('budget parser fixes', () => {
    it('never treats lowercase l in ordinary words as lakhs', () => {
      for (const text of [
        'Budget is $500 launch fee.',
        'Budget is $500 list price.',
        'We spent $500 last year. Budget is TBD.',
      ]) {
        const exprs = extractBudgetExpressions(text, segmentRequest(text))
        assert.ok(exprs.length >= 1, `Expected amount parsed for: ${text}`)
        assert.equal(exprs[0]?.maxAmount, 500, `Unexpected multiplier for: ${text}`)
        assert.equal(exprs[0]?.currency, 'USD')
        assert.equal(exprs[0]?.evidence.quote, '$500')
        assert.equal(validateEvidence(exprs[0]!.evidence, text).valid, true)
      }

      const spentResult = analyzeRequest('We spent $500 last year. Budget is TBD.')
      assert.equal(spentResult.checklistDecisions.find((d) => d.key === 'budget')?.status, 'mentioned-but-unclear')
    })

    it('rejects negative, zero, and separator-free adjacent numbers as confirmed budgets', () => {
      const negative = analyzeRequest('Build a website. Budget is -₹5000.')
      assert.equal(negative.budgetExpressions[0]?.validity, 'invalid-negative')
      assert.equal(negative.budgetExpressions[0]?.evidence.quote, '-₹5000')
      assert.equal(negative.checklistDecisions.find((d) => d.key === 'budget')?.status, 'mentioned-but-unclear')
      assert.ok(negative.contextWarnings.some((w) => /negative/iu.test(w)))

      const negativeUsd = analyzeRequest('Build a website. Budget is -$5000.')
      assert.equal(negativeUsd.budgetExpressions[0]?.validity, 'invalid-negative')
      assert.equal(negativeUsd.checklistDecisions.find((d) => d.key === 'budget')?.status, 'mentioned-but-unclear')

      const zero = analyzeRequest('Build a website. Budget is ₹0.')
      assert.equal(zero.budgetExpressions[0]?.validity, 'invalid-zero')
      assert.equal(zero.checklistDecisions.find((d) => d.key === 'budget')?.status, 'mentioned-but-unclear')
      assert.ok(zero.contextWarnings.some((w) => /zero/iu.test(w)))

      const adjacent = analyzeRequest('Build a website. Budget is 100 200 USD.')
      assert.equal(adjacent.budgetExpressions[0]?.validity, 'ambiguous-range')
      assert.equal(adjacent.budgetExpressions[0]?.evidence.quote, '100 200 USD')
      assert.equal(adjacent.checklistDecisions.find((d) => d.key === 'budget')?.status, 'mentioned-but-unclear')
      assert.ok(adjacent.contextWarnings.some((w) => /adjacent numbers/iu.test(w)))
    })

    it('supports valid suffix INR formats (20L - 30L INR and 15-20 L)', () => {
      const suffix = analyzeRequest('Build a website. Budget is 20L - 30L INR.')
      assert.equal(suffix.budgetExpressions[0]?.currency, 'INR')
      assert.equal(suffix.budgetExpressions[0]?.minAmount, 2_000_000)
      assert.equal(suffix.budgetExpressions[0]?.maxAmount, 3_000_000)
      assert.equal(suffix.budgetExpressions[0]?.validity, 'valid')
      assert.equal(suffix.checklistDecisions.find((d) => d.key === 'budget')?.status, 'addressed-clearly')

      const spacedL = analyzeRequest('Build a website. Budget is 15-20 L.')
      assert.equal(spacedL.budgetExpressions[0]?.currency, 'INR')
      assert.equal(spacedL.budgetExpressions[0]?.minAmount, 1_500_000)
      assert.equal(spacedL.budgetExpressions[0]?.maxAmount, 2_000_000)
      assert.equal(spacedL.checklistDecisions.find((d) => d.key === 'budget')?.status, 'addressed-clearly')
    })

    it('distinguishes project budgets from ticket prices and hosting costs', () => {
      const ticket = analyzeRequest('Ticket price is ₹500 per person. Budget is flexible.')
      assert.equal(ticket.budgetExpressions[0]?.scope, 'line-item')
      assert.equal(ticket.checklistDecisions.find((d) => d.key === 'budget')?.status, 'mentioned-but-unclear')

      const mixed = 'Build a website. Budget is ₹5L. The hosting cost is ₹20,000.'
      const conflicts = detectPotentialContradictions(mixed)
      assert.deepStrictEqual(conflicts, [])

      const result = analyzeRequest(mixed)
      assert.equal(result.budgetExpressions.find((e) => e.raw === '₹5L')?.scope, 'project-budget')
      assert.equal(result.budgetExpressions.find((e) => e.raw === '₹20,000')?.scope, 'line-item')
      const brief = createGeneratedBrief(result)
      const budgetSection = brief.sections.find((s) => s.id === 'budget')
      assert.ok(budgetSection)
      assert.ok(budgetSection.entries.some((entry) => entry.text.includes('₹5L')))
      assert.ok(!budgetSection.entries.some((entry) => entry.text.includes('₹20,000')))
    })

    it('flags cross-currency project budgets as non-comparable requiring review', () => {
      const text = 'Budget is ₹10 lakhs. Budget is $20,000.'
      const conflicts = detectPotentialContradictions(text)
      assert.equal(conflicts.length, 1)
      assert.equal(conflicts[0]?.category, 'budget')
      assert.match(conflicts[0]?.explanation ?? '', /different currencies/iu)
      assert.match(conflicts[0]?.explanation ?? '', /Direct comparison is not possible/iu)
    })
  })

  describe('date extraction, normalization, and deadline conflicts', () => {
    it('preserves year in day-month-comma-year dates and flags 1-year deadline conflicts', () => {
      const text = 'The project deadline is 30 Jan, 2027. The project deadline is 30 Jan, 2028.'
      const conflicts = detectPotentialContradictions(text)
      assert.equal(conflicts.length, 1)
      assert.equal(conflicts[0]?.category, 'deadline')
      assert.ok(conflicts[0]?.explanation.includes('2027-01-30'))
      assert.ok(conflicts[0]?.explanation.includes('2028-01-30'))
    })

    it('supports unambiguous US slash dates and detects ambiguous slash dates without guessing', () => {
      assert.equal(normalizeDateExpression('06/13/2027')?.isoKey, '2027-06-13')
      assert.equal(normalizeDateExpression('06/20/2027')?.isoKey, '2027-06-20')

      const usConflict = detectPotentialContradictions('The project deadline is 06/13/2027. The project deadline is 06/20/2027.')
      assert.equal(usConflict.length, 1)
      assert.equal(usConflict[0]?.category, 'deadline')

      const ambiguous = normalizeDateExpression('01/06/2027')
      assert.equal(ambiguous?.kind, 'ambiguous-slash')
      if (ambiguous?.kind === 'ambiguous-slash') {
        assert.deepStrictEqual(ambiguous.candidates, ['2027-06-01', '2027-01-06'])
        assert.equal(areNormalizedDatesEqual(ambiguous, normalizeDateExpression('June 1, 2027')!), undefined)
        assert.equal(areNormalizedDatesEqual(ambiguous, normalizeDateExpression('August 15, 2027')!), false)
      }

      const ambiguousAnalysis = analyzeRequest('The project deadline is 01/06/2027.')
      assert.ok(ambiguousAnalysis.contextWarnings.some((w) => /ambiguous/iu.test(w)))
    })

    it('detects deadline conflicts across different prepositions (due by vs on)', () => {
      const text = 'The project deadline is due by June 1, 2027. The project deadline is on June 15, 2027.'
      const conflicts = detectPotentialContradictions(text)
      assert.equal(conflicts.length, 1)
      assert.equal(conflicts[0]?.category, 'deadline')
      assert.match(conflicts[0]?.explanation ?? '', /due by/u)
      assert.match(conflicts[0]?.explanation ?? '', /on/u)
    })
  })

  describe('generated brief budget section', () => {
    it('places confirmed project budgets in the Confirmed budget section', () => {
      const result = analyzeRequest('Build a website. Budget is ₹15-20L.')
      const brief = createGeneratedBrief(result)
      const budgetSection = brief.sections.find((s) => s.id === 'budget')

      assert.ok(budgetSection)
      assert.equal(budgetSection.heading, 'Confirmed budget')
      assert.ok(budgetSection.entries.some((entry) => entry.text.includes('₹15-20L')))
      assert.equal(validateEvidence(budgetSection.entries[0]!.evidence[0]!, result.originalRequest).valid, true)
    })
  })

  describe('clarification validation, workspace state, and exports', () => {
    it('deduplicates question IDs, bounds lengths, validates timestamps, and rejects malformed records', () => {
      const questions = [{ id: 'question-1', relatedDecisionId: 'budget' }]
      const oversizedAnswer = 'A'.repeat(MAX_CLARIFICATION_ANSWER_LENGTH + 500)
      const oversizedAuthor = 'B'.repeat(MAX_CLARIFICATION_AUTHOR_LENGTH + 100)

      const normalized = normalizeClarifications([
        null as unknown as ClientClarification,
        { questionId: 'question-1', answer: 'First answer', author: 'Client', timestamp: '2026-12-27T10:00:00.000Z' },
        { questionId: 'question-1', answer: oversizedAnswer, author: oversizedAuthor, timestamp: '2026-12-27T12:00:00.000Z' },
        { questionId: 'question-2', answer: 'Bad timestamp', author: 'Client', timestamp: 'not-a-date' },
        { questionId: 'question-3', answer: '   ', author: 'Client', timestamp: '2026-12-27T12:00:00.000Z' },
      ], questions)

      assert.equal(normalized.length, 1)
      assert.equal(normalized[0]?.questionId, 'question-1')
      assert.equal(normalized[0]?.answer.length, MAX_CLARIFICATION_ANSWER_LENGTH)
      assert.equal(normalized[0]?.author.length, MAX_CLARIFICATION_AUTHOR_LENGTH)
      assert.equal(normalized[0]?.relatedDecisionId, 'budget')
      assert.equal(normalized[0]?.timestamp, '2026-12-27T12:00:00.000Z')
    })

    it('resets context on sample switch, cascades user-question clarification deletion, and blocks stale clarification saves', () => {
      let state = workspaceReducer(initialWorkspaceState, {
        type: 'context-changed',
        context: { domainProfile: 'ecommerce', currencyHint: 'INR' },
      })
      state = workspaceReducer(state, { type: 'sample-selected', request: 'Build a modern website quickly' })
      assert.deepStrictEqual(state.context, {})

      const result = analyzeRequest('Build a website with Razorpay.')
      state = workspaceReducer(state, { type: 'analysis-succeeded', result })
      state = workspaceReducer(state, { type: 'user-question-added', wording: 'Custom follow-up?', priority: 'should' })
      const customQuestionId = state.questionWorkspace!.items.find((q) => q.origin === 'user')!.id

      state = workspaceReducer(state, {
        type: 'clarification-recorded',
        clarification: {
          questionId: customQuestionId,
          answer: 'Yes, include invoices.',
          author: 'Client',
          timestamp: '2026-12-27T12:00:00.000Z',
        },
      })
      assert.equal(state.clarifications.length, 1)

      // Deleting the user question removes its orphaned clarification.
      state = workspaceReducer(state, { type: 'user-question-removed', questionId: customQuestionId })
      assert.equal(state.clarifications.length, 0)
      assert.equal(state.result?.clarifications.length, 0)

      // Stale analysis rejects new clarifications.
      state = workspaceReducer(state, { type: 'request-changed', request: 'Build a mobile app.' })
      assert.equal(state.analysisStale, true)
      state = workspaceReducer(state, {
        type: 'clarification-recorded',
        clarification: {
          questionId: result.questions[0]!.id,
          answer: 'Should be ignored while stale.',
          author: 'Client',
          timestamp: '2026-12-27T12:05:00.000Z',
        },
      })
      assert.equal(state.clarifications.length, 0)
    })

    it('includes clarifications, implied dependencies, and context warnings in Markdown exports with strict separation', () => {
      const request = 'Build a website with Razorpay on Vercel. Budget is -₹5000.'
      const initial = analyzeRequest(request)
      const q = initial.questions.find((item) => item.relatedDecisionId === 'budget')!
      const result = analyzeRequest(request, {
        clarifications: [{
          questionId: q.id,
          answer: 'Corrected budget is ₹12 lakhs.',
          author: 'Rohan',
          timestamp: '2026-12-27T12:00:00.000Z',
        }],
      })
      const brief = createEditableBrief(createGeneratedBrief(result))
      const md = formatAllWorkspaceMarkdown({
        result,
        brief,
        checklist: createDeliverablesChecklist(result),
        questions: createQuestionWorkspace(result.questions),
      })

      assert.match(md, /Context warnings/u)
      assert.match(md, /negative/iu)
      assert.match(md, /Implied dependencies \(review aid/u)
      assert.match(md, /Client clarification \(separate provenance/u)
      assert.match(md, /Corrected budget is ₹12 lakhs\./u)
      assert.match(md, /Recorded by: Rohan/u)
      assert.match(md, /Readiness after clarifications:/u)
      assert.ok(md.includes(request))
    })

    it('formats ISO timestamps into readable text and preserves invalid strings safely', () => {
      const readable = formatReadableTimestamp('2026-12-27T12:00:00.000Z')
      assert.notEqual(readable, '2026-12-27T12:00:00.000Z')
      assert.match(readable, /2026/u)
      assert.equal(formatReadableTimestamp('invalid-date'), 'invalid-date')
    })
  })
})
