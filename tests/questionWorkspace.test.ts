import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import {
  addUserQuestion,
  changeWorkspaceQuestionPriority,
  createQuestionWorkspace,
  editWorkspaceQuestion,
  groupQuestionsByPriority,
  removeUserQuestion,
  resetGeneratedQuestionWording,
  toggleWorkspaceQuestionResolved,
} from '../src/utils/questionWorkspace.ts'
import { initialWorkspaceState, workspaceReducer } from '../src/utils/workspaceState.ts'

describe('client question workspace', () => {
  it('copies the actual engine-generated questions and preserves their source references', () => {
    const result = analyzeRequest('Build a modern website quickly.')
    const workspace = createQuestionWorkspace(result.questions)

    assert.equal(workspace.items.length, result.questions.length)
    for (let index = 0; index < result.questions.length; index += 1) {
      const generated = result.questions[index]
      const item = workspace.items[index]
      assert.ok(generated)
      assert.ok(item)
      assert.equal(item.origin, 'engine')
      assert.equal(item.wording, generated.question)
      assert.equal(item.originalQuestion, generated.question)
      assert.equal(item.priority, generated.priority)
      assert.equal(item.relatedDecisionId, generated.relatedDecisionId)
      assert.deepStrictEqual(item.evidenceReferences, generated.evidenceReferences)
    }
  })

  it('groups questions in Must, Should, Nice to have order and omits empty groups', () => {
    const workspace = createQuestionWorkspace([])
    const withMust = addUserQuestion(workspace, 'Must question?', 'must')
    const withShould = addUserQuestion(withMust, 'Should question?', 'should')
    const withNice = addUserQuestion(withShould, 'Optional question?', 'nice-to-have')
    const groups = groupQuestionsByPriority(withNice)

    assert.deepStrictEqual(groups.map((group) => group.priority), ['must', 'should', 'nice-to-have'])
    const oneGroup = groupQuestionsByPriority(createQuestionWorkspace([]))
    assert.deepStrictEqual(oneGroup, [])
  })

  it('edits generated wording without changing the original engine question and can reset it', () => {
    const result = analyzeRequest('Build a modern website quickly.')
    const originalQuestions = structuredClone(result.questions)
    const workspace = createQuestionWorkspace(result.questions)
    const question = workspace.items[0]
    assert.ok(question)
    const edited = editWorkspaceQuestion(workspace, question.id, 'What launch date should we plan for?')
    const item = edited.items.find((candidate) => candidate.id === question.id)

    assert.equal(item?.wording, 'What launch date should we plan for?')
    assert.equal(item?.wordingEdited, true)
    assert.equal(item?.originalQuestion, question.originalQuestion)
    assert.deepStrictEqual(result.questions, originalQuestions)
    const reset = resetGeneratedQuestionWording(edited, question.id)
    assert.equal(reset.items.find((candidate) => candidate.id === question.id)?.wording, question.originalQuestion)
    assert.equal(reset.items.find((candidate) => candidate.id === question.id)?.wordingEdited, false)
  })

  it('changes priority independently and recognizes returning to original priority', () => {
    const generated = analyzeRequest('Build a website with 5 pages.')
    const workspace = createQuestionWorkspace(generated.questions)
    const question = workspace.items[0]
    assert.ok(question)
    const changedPriority = question.priority === 'must' ? 'should' : 'must'
    const changed = changeWorkspaceQuestionPriority(workspace, question.id, changedPriority)
    assert.equal(changed.items.find((item) => item.id === question.id)?.priority, changedPriority)
    assert.equal(changed.items.find((item) => item.id === question.id)?.priorityEdited, true)
    const restored = changeWorkspaceQuestionPriority(changed, question.id, question.priority)
    assert.equal(restored.items.find((item) => item.id === question.id)?.priorityEdited, false)
    assert.equal(generated.questions[0]?.priority, question.priority)
  })

  it('toggles resolved state without changing wording, priority, evidence or engine data', () => {
    const result = analyzeRequest('Build a modern website quickly.')
    const original = structuredClone(result.questions)
    const workspace = createQuestionWorkspace(result.questions)
    const question = workspace.items[0]
    assert.ok(question)
    const resolved = toggleWorkspaceQuestionResolved(workspace, question.id)
    const item = resolved.items.find((candidate) => candidate.id === question.id)

    assert.equal(item?.resolved, true)
    assert.equal(item?.wording, question.wording)
    assert.equal(item?.priority, question.priority)
    assert.deepStrictEqual(item?.evidenceReferences, question.evidenceReferences)
    assert.deepStrictEqual(result.questions, original)
  })

  it('adds user-authored questions without fabricated evidence, prevents duplicates and deletes only user items', () => {
    const generated = analyzeRequest('Build a website.')
    const workspace = createQuestionWorkspace(generated.questions)
    const withUser = addUserQuestion(workspace, 'Who supplies the final copy?', 'should')
    const userQuestion = withUser.items.find((item) => item.origin === 'user')
    assert.ok(userQuestion)
    assert.equal(userQuestion.relatedDecisionId, null)
    assert.deepStrictEqual(userQuestion.evidenceReferences, [])

    const duplicate = addUserQuestion(withUser, '  WHO supplies the final copy?  ', 'must')
    assert.strictEqual(duplicate, withUser)
    const removed = removeUserQuestion(withUser, userQuestion.id)
    assert.ok(!removed.items.some((item) => item.id === userQuestion.id))
    assert.equal(removed.items.length, workspace.items.length)
    assert.equal(removeUserQuestion(workspace, workspace.items[0]?.id ?? '').items.length, workspace.items.length)
    const next = addUserQuestion(removed, 'When is the review?', 'nice-to-have')
    assert.equal(next.items.find((item) => item.origin === 'user')?.id, 'user-question-2')
  })

  it('keeps an empty question workspace empty', () => {
    const workspace = createQuestionWorkspace([])
    assert.deepStrictEqual(workspace.items, [])
    assert.deepStrictEqual(groupQuestionsByPriority(workspace), [])
  })

  it('persists wording, priority, resolution and user questions through navigation', () => {
    const result = analyzeRequest('Build a modern website quickly.')
    const initial = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    const question = initial.questionWorkspace?.items[0]
    assert.ok(question)
    const wording = workspaceReducer(initial, {
      type: 'question-wording-edited',
      questionId: question.id,
      wording: 'What exact deadline should be used?',
    })
    const priority = workspaceReducer(wording, {
      type: 'question-priority-changed',
      questionId: question.id,
      priority: 'nice-to-have',
    })
    const resolved = workspaceReducer(priority, { type: 'question-resolution-toggled', questionId: question.id })
    const userAdded = workspaceReducer(resolved, {
      type: 'user-question-added',
      wording: 'Who approves the draft?',
      priority: 'must',
    })
    const toBrief = workspaceReducer(userAdded, { type: 'navigate', page: 'brief' })
    const back = workspaceReducer(toBrief, { type: 'navigate', page: 'review' })
    const stored = back.questionWorkspace?.items.find((item) => item.id === question.id)

    assert.strictEqual(back.result, result)
    assert.equal(stored?.wording, 'What exact deadline should be used?')
    assert.equal(stored?.priority, 'nice-to-have')
    assert.equal(stored?.resolved, true)
    assert.ok(back.questionWorkspace?.items.some((item) => item.origin === 'user' && item.wording === 'Who approves the draft?'))
    assert.equal(back.generatedQuestions?.[0]?.question, result.questions[0]?.question)
  })
})
