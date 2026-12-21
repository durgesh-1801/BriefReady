import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { detectProjectType, evaluateChecklistDecisions } from '../src/engine/checklists.ts'
import { detectPotentialContradictions } from '../src/engine/contradictions.ts'
import { extractCandidates } from '../src/engine/extractors.ts'
import {
  generateClientQuestions,
  type GeneratedClientQuestion,
} from '../src/engine/questionGenerator.ts'
import { detectVagueTerms } from '../src/engine/vagueTerms.ts'

function generate(request: string) {
  const projectType = detectProjectType(request)
  const candidates = extractCandidates(request)
  const vaguePhrases = detectVagueTerms(request)
  const contradictions = detectPotentialContradictions(request)
  const decisions = evaluateChecklistDecisions(
    request,
    projectType,
    candidates,
    vaguePhrases,
    contradictions,
  )
  return {
    projectType,
    candidates,
    vaguePhrases,
    contradictions,
    decisions,
    questions: generateClientQuestions(
      projectType,
      decisions,
      candidates,
      vaguePhrases,
      contradictions,
    ),
  }
}

function questionFor(questions: readonly GeneratedClientQuestion[], decisionId: string) {
  return questions.find((question) => question.relatedDecisionId === decisionId)
}

describe('generateClientQuestions', () => {
  it('generates a question for a missing decision without fabricating evidence', () => {
    const result = generate('We need a website.')
    const question = questionFor(result.questions, 'budget')

    assert.ok(question)
    assert.match(question.question, /budget range/u)
    assert.deepStrictEqual(question.evidenceReferences, [])
    assert.equal(question.priority, 'should')
  })

  it('generates a clarification question for a vague decision', () => {
    const result = generate('The website should look modern.')
    const question = questionFor(result.questions, 'design-brand')

    assert.ok(question)
    assert.match(question.question, /“modern”/u)
    assert.equal(question.evidenceReferences[0]?.quote, 'modern')
    assert.ok(question.reason.length > 0)
  })

  it('asks the client to clarify conflicting decisions', () => {
    const result = generate(
      'The website project deadline is June 1, 2027. The website project deadline is June 15, 2027.',
    )
    const question = questionFor(result.questions, 'timeline-milestones')

    assert.ok(question)
    assert.match(question.question, /Which date should the brief use/u)
    assert.equal(question.evidenceReferences.length, 2)
    assert.match(question.reason, /human review/u)
  })

  it('does not ask about a decision already addressed clearly', () => {
    const result = generate('The website needs 5 pages.')

    assert.equal(questionFor(result.questions, 'pages-and-count'), undefined)
  })

  it('prevents duplicate questions for the same decision', () => {
    const result = generate('We need a website.')
    const budgetDecision = result.decisions.find((decision) => decision.key === 'budget')
    assert.ok(budgetDecision)
    const questions = generateClientQuestions(
      'We need a website.',
      [budgetDecision, budgetDecision],
      result.candidates,
      result.vaguePhrases,
      result.contradictions,
    )

    assert.equal(questions.filter((question) => question.relatedDecisionId === 'budget').length, 1)
  })

  it('assigns different priorities by decision and allows overrides', () => {
    const result = generate('We need a website.')
    const defaultBudgetQuestion = questionFor(result.questions, 'budget')
    assert.equal(defaultBudgetQuestion?.priority, 'should')

    const overridden = generateClientQuestions(
      result.projectType,
      result.decisions,
      result.candidates,
      result.vaguePhrases,
      result.contradictions,
      { website: { budget: 'must' } },
    )
    assert.equal(questionFor(overridden, 'budget')?.priority, 'must')
  })

  it('returns no questions when there are no unresolved decisions', () => {
    assert.deepStrictEqual(generateClientQuestions('website', [], [], [], []), [])
  })

  it('retains universal budget and done questions for an unknown project type', () => {
    const result = generate('A general request with no project type.')

    assert.equal(result.projectType, 'unknown')
    assert.deepStrictEqual(result.questions.map((question) => [question.relatedDecisionId, question.priority]), [
      ['budget', 'should'],
      ['definition-of-done', 'must'],
    ])
  })

  it('generates separate questions for multiple unresolved decisions', () => {
    const result = generate('We need a website.')

    assert.ok(result.questions.length > 1)
    assert.equal(new Set(result.questions.map((question) => question.relatedDecisionId)).size, result.questions.length)
  })

  it('keeps generated questions concise and neutral', () => {
    const result = generate('We need a website.')

    for (const question of result.questions) {
      assert.ok(question.question.split(/\s+/u).length <= 20)
      assert.match(question.question, /\?$/u)
      assert.equal(question.editable, true)
    }
  })

  it('preserves decision evidence and related candidate references', () => {
    const result = generate(
      'The website project deadline is June 1, 2027. The website project deadline is June 15, 2027.',
    )
    const question = questionFor(result.questions, 'timeline-milestones')

    assert.ok(question)
    assert.equal(question.evidenceReferences.length, 2)
    assert.ok(question.relatedCandidateIds.length > 0)
    assert.ok(question.evidenceReferences.some((evidence) => evidence.quote.includes('June 1, 2027')))
  })

  it('does not invent questions beyond supplied unresolved decisions', () => {
    const result = generate('The website needs 5 pages.')
    const addressed = result.decisions.find((decision) => decision.key === 'pages-and-count')
    assert.ok(addressed)
    const questions = generateClientQuestions(
      result.projectType,
      [addressed],
      result.candidates,
      result.vaguePhrases,
      result.contradictions,
    )

    assert.deepStrictEqual(questions, [])
  })
})
