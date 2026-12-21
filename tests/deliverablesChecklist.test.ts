import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import {
  addUserChecklistItem,
  checklistCompletionCounts,
  createDeliverablesChecklist,
  editUserChecklistItem,
  filterChecklistItems,
  removeUserChecklistItem,
  setChecklistItemNote,
  toggleChecklistItem,
} from '../src/utils/deliverablesChecklist.ts'
import { initialWorkspaceState, workspaceReducer } from '../src/utils/workspaceState.ts'

describe('deliverables checklist', () => {
  it('generates stable checklist rows from actual confirmed, unclear and missing analysis requirements', () => {
    const result = analyzeRequest('Build a website with 5 pages. The design should look modern.')
    const checklist = createDeliverablesChecklist(result)

    assert.deepStrictEqual(checklist.items.map((item) => item.status), result.requirements.map((item) => item.classification))
    assert.deepStrictEqual(checklist.items.map((item) => item.id), result.requirements.map((item) => `analysis-${item.id}`))
    assert.ok(checklist.items.some((item) => item.status === 'confirmed' && item.description === '5 pages'))
    assert.ok(checklist.items.some((item) => item.status === 'unclear' && item.description.includes('modern')))
    assert.ok(checklist.items.some((item) => item.status === 'missing'))
  })

  it('preserves valid evidence for analyzed items and never adds evidence to missing decisions', () => {
    const result = analyzeRequest('Build a website with 5 pages. The design should look modern.')
    const checklist = createDeliverablesChecklist(result)

    for (const item of checklist.items) {
      const requirement = result.requirements.find((candidate) => candidate.id === item.sourceRequirementId)
      if (item.origin === 'analysis') assert.ok(requirement)
      if (item.status === 'missing') assert.deepStrictEqual(item.evidence, [])
      else {
        assert.ok(item.evidence.length > 0)
        for (const evidence of item.evidence) {
          assert.equal(result.originalRequest.slice(evidence.start, evidence.end), evidence.quote)
        }
      }
    }
  })

  it('toggles completion without changing analysis classifications or source result', () => {
    const result = analyzeRequest('Build a website with 5 pages.')
    const checklist = createDeliverablesChecklist(result)
    const first = checklist.items[0]
    assert.ok(first)
    const completed = toggleChecklistItem(checklist, first.id)
    const toggled = completed.items.find((item) => item.id === first.id)

    assert.equal(first.completed, false)
    assert.equal(toggled?.completed, true)
    assert.equal(toggled?.status, first.status)
    assert.equal(result.requirements[0]?.classification, first.status)
    assert.equal(result.originalRequest, 'Build a website with 5 pages.')
    assert.deepStrictEqual(checklistCompletionCounts(completed), { completed: 1, outstanding: checklist.items.length - 1 })
  })

  it('creates, edits and removes user-authored items without source evidence or engine classification changes', () => {
    const result = analyzeRequest('Build a website with 5 pages.')
    const initial = createDeliverablesChecklist(result)
    const added = addUserChecklistItem(initial, 'Ask for the brand guide', 'unclear')
    const userItem = added.items.find((item) => item.origin === 'user')
    assert.ok(userItem)
    assert.equal(userItem.status, 'unclear')
    assert.equal(userItem.statusSource, 'user')
    assert.deepStrictEqual(userItem.evidence, [])

    const edited = editUserChecklistItem(added, userItem.id, 'Request the current brand guide')
    assert.equal(edited.items.find((item) => item.id === userItem.id)?.description, 'Request the current brand guide')
    assert.deepStrictEqual(edited.items.filter((item) => item.origin === 'analysis').map((item) => item.status),
      initial.items.filter((item) => item.origin === 'analysis').map((item) => item.status))
    const removed = removeUserChecklistItem(edited, userItem.id)
    assert.ok(!removed.items.some((item) => item.id === userItem.id))
    const replacement = addUserChecklistItem(removed, 'Review the current copy', 'unclear')
    assert.equal(replacement.items.find((item) => item.origin === 'user')?.id, 'user-checklist-2')
  })

  it('keeps checklist notes separate and supports adding, editing and clearing them', () => {
    const result = analyzeRequest('Build a website.')
    const originalRequirements = structuredClone(result.requirements)
    const checklist = createDeliverablesChecklist(result)
    const item = checklist.items[0]
    assert.ok(item)
    const noted = setChecklistItemNote(checklist, item.id, 'Waiting on client confirmation')
    assert.equal(noted.items[0]?.note, 'Waiting on client confirmation')
    const cleared = setChecklistItemNote(noted, item.id, '')
    assert.equal(cleared.items[0]?.note, '')
    assert.deepStrictEqual(result.requirements, originalRequirements)
  })

  it('filters by confirmed, unclear and missing status', () => {
    const checklist = createDeliverablesChecklist(analyzeRequest('Build a website. The design should look modern.'))

    for (const status of ['confirmed', 'unclear', 'missing'] as const) {
      assert.ok(filterChecklistItems(checklist, status).every((item) => item.status === status))
    }
    assert.equal(filterChecklistItems(checklist, 'all').length, checklist.items.length)
  })

  it('preserves checklist progress, user items and notes while navigating workspace pages', () => {
    const result = analyzeRequest('Build a website with 5 pages.')
    const analyzed = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    const first = analyzed.checklist?.items[0]
    assert.ok(first)
    const completed = workspaceReducer(analyzed, { type: 'checklist-item-toggled', itemId: first.id })
    const userAdded = workspaceReducer(completed, {
      type: 'checklist-item-added',
      description: 'Prepare launch checklist',
      status: 'unclear',
    })
    const userItem = userAdded.checklist?.items.find((item) => item.origin === 'user')
    assert.ok(userItem)
    const withNote = workspaceReducer(userAdded, { type: 'checklist-item-note-edited', itemId: userItem.id, note: 'Before handoff' })
    const toBrief = workspaceReducer(withNote, { type: 'navigate', page: 'brief' })
    const back = workspaceReducer(toBrief, { type: 'navigate', page: 'review' })

    assert.strictEqual(back.result, result)
    assert.equal(back.checklist?.items.find((item) => item.id === first.id)?.completed, true)
    assert.equal(back.checklist?.items.find((item) => item.id === userItem.id)?.note, 'Before handoff')
    assert.equal(back.checklist?.items.find((item) => item.id === userItem.id)?.origin, 'user')
  })
})
