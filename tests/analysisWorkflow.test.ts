import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { SAMPLE_REQUESTS } from '../src/data/sampleRequests.ts'
import {
  AnalysisRunner,
  MAX_REQUEST_LENGTH,
  validateClientRequest,
} from '../src/utils/analysisRunner.ts'
import {
  initialWorkspaceState,
  workspaceReducer,
} from '../src/utils/workspaceState.ts'

describe('new analysis workflow', () => {
  it('rejects empty input without calling the analysis engine', async () => {
    let calls = 0
    const runner = new AnalysisRunner(() => {
      calls += 1
      return analyzeRequest('unexpected')
    })

    assert.deepStrictEqual(validateClientRequest(''), {
      valid: false,
      message: 'Enter the client request before starting an analysis.',
    })
    assert.equal((await runner.run('')).status, 'invalid')
    assert.equal(calls, 0)
  })

  it('rejects whitespace-only input without normalizing or analyzing it', async () => {
    const request = ' \t\n  '
    let received: string | undefined
    const runner = new AnalysisRunner((originalRequest) => {
      received = originalRequest
      return analyzeRequest(originalRequest)
    })

    assert.equal(validateClientRequest(request).valid, false)
    assert.equal((await runner.run(request)).status, 'invalid')
    assert.equal(received, undefined)
  })

  it('runs the real engine and preserves all original whitespace exactly', async () => {
    const request = '  Build a website with 4 pages.  \n'
    let passedToEngine = ''
    const runner = new AnalysisRunner((originalRequest) => {
      passedToEngine = originalRequest
      return analyzeRequest(originalRequest)
    })

    const output = await runner.run(request)

    assert.equal(output.status, 'success')
    assert.equal(passedToEngine, request)
    if (output.status === 'success') {
      assert.equal(output.result.originalRequest, request)
      assert.ok(output.result.confirmedRequirements.some((item) => item.description === '4 pages'))
    }
  })

  it('enforces the maximum in the same UTF-16 indexing units used by the engine', async () => {
    assert.equal(validateClientRequest('x'.repeat(MAX_REQUEST_LENGTH)).valid, true)
    assert.equal(validateClientRequest('x'.repeat(MAX_REQUEST_LENGTH + 1)).valid, false)
    let calls = 0
    const runner = new AnalysisRunner(() => {
      calls += 1
      return analyzeRequest('not called')
    })

    const output = await runner.run('x'.repeat(MAX_REQUEST_LENGTH + 1))
    assert.equal(output.status, 'invalid')
    assert.equal(calls, 0)
  })

  it('loads one of the original golden requests as the selected sample', () => {
    const sample = SAMPLE_REQUESTS.find((item) => item.id === 'R2')
    assert.ok(sample)
    const state = workspaceReducer(initialWorkspaceState, {
      type: 'sample-selected',
      request: sample.request,
    })

    assert.equal(state.request, sample.request)
    assert.equal(state.result, null)
  })

  it('stores a complete result and navigates to Review after successful analysis', async () => {
    const request = SAMPLE_REQUESTS[1]?.request
    assert.ok(request)
    const runner = new AnalysisRunner()
    const outcome = await runner.run(request)
    assert.equal(outcome.status, 'success')
    if (outcome.status !== 'success') return

    const state = workspaceReducer(initialWorkspaceState, {
      type: 'analysis-succeeded',
      result: outcome.result,
    })

    assert.equal(state.page, 'review')
    assert.strictEqual(state.result, outcome.result)
    assert.equal(state.result?.originalRequest, request)
    assert.equal(state.result?.segments.length, analyzeRequest(request).segments.length)
    assert.equal(state.result?.questions.length, analyzeRequest(request).questions.length)
  })

  it('keeps the current result when navigating back to New Analysis', () => {
    const request = 'Build a website.'
    const result = analyzeRequest(request)
    const reviewed = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    const returned = workspaceReducer(reviewed, { type: 'navigate', page: 'new-analysis' })

    assert.equal(returned.page, 'new-analysis')
    assert.strictEqual(returned.result, result)
    assert.equal(returned.request, request)
  })

  it('preserves a result during editing, and clears it only on explicit clear or sample replacement', () => {
    const result = analyzeRequest('Build a website.')
    const reviewed = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    const edited = workspaceReducer(reviewed, { type: 'request-changed', request: 'Build a dashboard.' })
    assert.strictEqual(edited.result, result)

    const sample = SAMPLE_REQUESTS[2]
    assert.ok(sample)
    const replaced = workspaceReducer(edited, { type: 'sample-selected', request: sample.request })
    assert.equal(replaced.request, sample.request)
    assert.equal(replaced.result, null)

    const cleared = workspaceReducer(reviewed, { type: 'cleared' })
    assert.equal(cleared.request, '')
    assert.equal(cleared.result, null)
    assert.equal(cleared.page, 'review')
  })

  it('resets only editable brief content and preserves checklist and question edits', () => {
    const result = analyzeRequest('Build a website with 4 pages.')
    const reviewed = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    const withBriefEdit = workspaceReducer(reviewed, { type: 'brief-title-edited', title: 'Custom title' })
    const withChecklistEdit = workspaceReducer(withBriefEdit, {
      type: 'checklist-item-added',
      description: 'Confirm the final copy',
      status: 'unclear',
    })
    const withQuestionEdit = workspaceReducer(withChecklistEdit, {
      type: 'user-question-added',
      wording: 'Who approves the final copy?',
      priority: 'must',
    })
    const originalChecklist = withQuestionEdit.checklist
    const originalQuestions = withQuestionEdit.questionWorkspace

    const reset = workspaceReducer(withQuestionEdit, { type: 'brief-reset' })

    assert.equal(reset.editableBrief?.title, reset.generatedBrief?.title)
    assert.strictEqual(reset.checklist, originalChecklist)
    assert.strictEqual(reset.questionWorkspace, originalQuestions)
    assert.ok(reset.checklist?.items.some((item) => item.description === 'Confirm the final copy'))
    assert.ok(reset.questionWorkspace?.items.some((question) => question.wording === 'Who approves the final copy?'))
  })

  it('returns an understandable error when the engine throws and retains an earlier result', async () => {
    const existingResult = analyzeRequest('Build a website.')
    const previous = workspaceReducer(initialWorkspaceState, {
      type: 'analysis-succeeded',
      result: existingResult,
    })
    const runner = new AnalysisRunner(() => {
      throw new Error('internal detail not for the client')
    })

    const outcome = await runner.run('Build a dashboard.')
    assert.deepStrictEqual(outcome, {
      status: 'error',
      message: 'The request could not be analyzed. Please try again.',
    })
    if (outcome.status === 'error') {
      const failed = workspaceReducer(previous, { type: 'analysis-failed', message: outcome.message })
      assert.equal(failed.error, outcome.message)
      assert.strictEqual(failed.result, existingResult)
      assert.equal(failed.isAnalyzing, false)
    }
  })

  it('rejects a second submission while one is running', async () => {
    const runner = new AnalysisRunner(analyzeRequest)
    const firstSubmission = runner.run('Build a website.')
    assert.equal(runner.isRunning, true)
    const secondSubmission = await runner.run('Build a dashboard.')
    assert.deepStrictEqual(secondSubmission, { status: 'busy' })

    const completed = await firstSubmission
    assert.equal(completed.status, 'success')
    assert.equal(runner.isRunning, false)
  })
})
