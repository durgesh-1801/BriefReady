import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import {
  addUserBriefNote,
  createEditableBrief,
  createGeneratedBrief,
  editBriefSection,
  editBriefTitle,
  editUserBriefNote,
  removeUserBriefNote,
  resetEditableBrief,
  type EditableBriefDocument,
  type GeneratedBriefDocument,
} from '../src/utils/briefDocument.ts'
import { initialWorkspaceState, workspaceReducer } from '../src/utils/workspaceState.ts'
import { createDeliverablesChecklist } from '../src/utils/deliverablesChecklist.ts'
import { createQuestionWorkspace, type QuestionWorkspace } from '../src/utils/questionWorkspace.ts'
import type { QuestionPriority } from '../src/engine/questionGenerator.ts'

interface GeneratedBriefProps {
  result: ReturnType<typeof analyzeRequest> | null
  generated: GeneratedBriefDocument | null
  editable: EditableBriefDocument | null
  checklist: ReturnType<typeof createDeliverablesChecklist> | null
  questionWorkspace: QuestionWorkspace | null
  onSectionEdit: (sectionId: string, changes: { heading?: string; content?: string }) => void
  onTitleEdit: (title: string) => void
  onAddNote: (text: string) => void
  onEditNote: (noteId: string, text: string) => void
  onRemoveNote: (noteId: string) => void
  onReset: () => void
  onToggleChecklistItem: (itemId: string) => void
  onAddChecklistItem: (description: string, status: 'confirmed' | 'unclear' | 'missing') => void
  onEditChecklistItem: (itemId: string, description: string) => void
  onRemoveChecklistItem: (itemId: string) => void
  onEditChecklistNote: (itemId: string, note: string) => void
  onEditQuestion: (questionId: string, wording: string) => void
  onChangeQuestionPriority: (questionId: string, priority: QuestionPriority) => void
  onToggleQuestionResolved: (questionId: string) => void
  onAddQuestion: (wording: string, priority: QuestionPriority) => void
  onRemoveQuestion: (questionId: string) => void
  onResetQuestionWording: (questionId: string) => void
}

interface ReviewProps {
  result: ReturnType<typeof analyzeRequest> | null
  onNavigateToBrief?: () => void
}

describe('generated brief workspace', () => {
  let vite: ViteDevServer
  let GeneratedBriefPage: ComponentType<GeneratedBriefProps>
  let AnalysisReviewPage: ComponentType<ReviewProps>

  before(async () => {
    vite = await createServer({
      configFile: 'vite.config.ts',
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    })
    const [briefModule, reviewModule] = await Promise.all([
      vite.ssrLoadModule('/src/pages/GeneratedBriefPage.tsx') as Promise<{ GeneratedBriefPage: ComponentType<GeneratedBriefProps> }>,
      vite.ssrLoadModule('/src/pages/AnalysisReviewPage.tsx') as Promise<{ AnalysisReviewPage: ComponentType<ReviewProps> }>,
    ])
    GeneratedBriefPage = briefModule.GeneratedBriefPage
    AnalysisReviewPage = reviewModule.AnalysisReviewPage
  })

  after(async () => {
    await vite?.close()
  })

  function render(
    result: ReturnType<typeof analyzeRequest> | null,
    generated: GeneratedBriefDocument | null,
    editable: EditableBriefDocument | null,
    workspace?: QuestionWorkspace | null,
  ): string {
    return renderToStaticMarkup(createElement(GeneratedBriefPage, {
      result,
      generated,
      editable,
      checklist: result ? createDeliverablesChecklist(result) : null,
      questionWorkspace: workspace === undefined ? (result ? createQuestionWorkspace(result.questions) : null) : workspace,
      onSectionEdit: () => undefined,
      onTitleEdit: () => undefined,
      onAddNote: () => undefined,
      onEditNote: () => undefined,
      onRemoveNote: () => undefined,
      onReset: () => undefined,
      onToggleChecklistItem: () => undefined,
      onAddChecklistItem: () => undefined,
      onEditChecklistItem: () => undefined,
      onRemoveChecklistItem: () => undefined,
      onEditChecklistNote: () => undefined,
      onEditQuestion: () => undefined,
      onChangeQuestionPriority: () => undefined,
      onToggleQuestionResolved: () => undefined,
      onAddQuestion: () => undefined,
      onRemoveQuestion: () => undefined,
      onResetQuestionWording: () => undefined,
    }))
  }

  it('uses confirmed requirements as facts and categorizes confirmed details', () => {
    const result = analyzeRequest('Build a website with 5 pages and a contact form. Make it modern.')
    const generated = createGeneratedBrief(result)
    const confirmedEntries = generated.sections.flatMap((section) => section.entries.filter((entry) => entry.status === 'confirmed'))
    const generatedFacts = confirmedEntries.map((entry) => entry.text)

    assert.ok(result.confirmedRequirements.length > 0)
    assert.ok(generatedFacts.includes('website'))
    assert.ok(generatedFacts.includes('5 pages'))
    assert.ok(generatedFacts.includes('contact form'))
    assert.ok(!generatedFacts.some((fact) => fact.includes('modern')))
    assert.ok(generated.sections.some((section) => section.id === 'features' && section.entries.some((entry) => entry.text === 'contact form')))
  })

  it('marks unclear and missing decisions To be confirmed and keeps their distinction', () => {
    const result = analyzeRequest('Build a website. The website should look modern.')
    const generated = createGeneratedBrief(result)
    const open = generated.sections.find((section) => section.id === 'open-decisions')
    assert.ok(open)
    const unclearEntry = open.entries.find((entry) => entry.text.includes('modern'))
    const missingEntry = open.entries.find((entry) => entry.sourceRequirementId?.startsWith('missing-'))

    assert.ok(unclearEntry)
    assert.match(unclearEntry.text, /^To be confirmed/u)
    assert.ok(unclearEntry.evidence.length > 0)
    assert.ok(missingEntry)
    assert.match(missingEntry.text, /To be confirmed/u)
    assert.match(missingEntry.text, /not mentioned in the original request/u)
    assert.deepStrictEqual(missingEntry.evidence, [])
  })

  it('keeps contradictory statements unresolved and retains their exact evidence references', () => {
    const result = analyzeRequest('The website should have 5 pages. The website should have 7 pages.')
    const generated = createGeneratedBrief(result)
    const noteSection = generated.sections.find((section) => section.id === 'clarification-notes')
    assert.ok(noteSection)
    const conflictEntry = noteSection.entries.find((entry) => entry.status === 'to-be-confirmed')
    assert.ok(conflictEntry)
    assert.match(conflictEntry.text, /Human review required/u)
    assert.equal(conflictEntry.evidence.length, 2)
    assert.equal(conflictEntry.evidence[0]?.quote, result.contradictions[0]?.first.evidence.quote)
    assert.equal(conflictEntry.evidence[1]?.quote, result.contradictions[0]?.second.evidence.quote)
    for (const evidence of conflictEntry.evidence) {
      assert.equal(result.originalRequest.slice(evidence.start, evidence.end), evidence.quote)
    }
  })

  it('preserves evidence references for every generated confirmed fact', () => {
    const result = analyzeRequest('The client will send product photos. Use WordPress by 20 June 2027.')
    const generated = createGeneratedBrief(result)
    const entries = generated.sections.flatMap((section) => section.entries).filter((entry) => entry.status === 'confirmed')
    assert.ok(entries.length > 0)
    for (const entry of entries) {
      assert.ok(entry.evidence.length > 0)
      for (const evidence of entry.evidence) {
        assert.equal(result.originalRequest.slice(evidence.start, evidence.end), evidence.quote)
      }
    }
  })

  it('excludes a confirmed requirement whose evidence no longer validates', () => {
    const result = analyzeRequest('Build a website.')
    const website = result.confirmedRequirements.find((requirement) => requirement.description === 'website')
    assert.ok(website)
    website.evidence[0].quote = 'a different phrase'
    const generated = createGeneratedBrief(result)
    const confirmedEntries = generated.sections.flatMap((section) => section.entries).filter((entry) => entry.status === 'confirmed')

    assert.ok(!confirmedEntries.some((entry) => entry.text === 'website'))
  })

  it('edits headings and generated text without mutating generated content or analysis results', () => {
    const result = analyzeRequest('Build a website with 4 pages.')
    const generated = createGeneratedBrief(result)
    const initial = createEditableBrief(generated)
    const editedTitle = editBriefTitle(initial, 'Client-ready project brief')
    const edited = editBriefSection(editedTitle, 'scope-deliverables', {
      heading: 'Scope confirmed with client',
      content: 'The client confirmed four pages.',
    })
    const scope = edited.sections.find((section) => section.id === 'scope-deliverables')

    assert.equal(scope?.isEdited, true)
    assert.equal(scope?.generatedContent, generated.sections.find((section) => section.id === 'scope-deliverables')?.content)
    assert.equal(result.originalRequest, 'Build a website with 4 pages.')
    assert.equal(edited.title, 'Client-ready project brief')
    assert.equal(edited.titleEdited, true)
    assert.ok(generated.sections.find((section) => section.id === 'scope-deliverables')?.content !== scope?.content)
  })

  it('adds, edits and removes user-authored notes separately from engine entries', () => {
    const generated = createGeneratedBrief(analyzeRequest('Build a website.'))
    const initial = createEditableBrief(generated)
    const withNote = addUserBriefNote(initial, 'Ask for the brand guide.')
    const note = withNote.userNotes[0]
    assert.ok(note)
    assert.equal(note.origin, 'user')
    assert.equal(note.text, 'Ask for the brand guide.')

    const edited = editUserBriefNote(withNote, note.id, 'Request the existing brand guide.')
    assert.equal(edited.userNotes[0]?.text, 'Request the existing brand guide.')
    assert.ok(edited.sections.flatMap((section) => section.entries).every((entry) => entry.origin === 'engine'))
    assert.deepStrictEqual(removeUserBriefNote(edited, note.id).userNotes, [])
  })

  it('resets title, section edits and user notes to the generated version', () => {
    const generated = createGeneratedBrief(analyzeRequest('Build a website with 4 pages.'))
    const initial = createEditableBrief(generated)
    const changed = addUserBriefNote(
      editBriefSection(editBriefTitle(initial, 'Edited title'), 'overview', { content: 'Edited overview.' }),
      'A personal note.',
    )
    const reset = resetEditableBrief(generated)

    assert.equal(reset.title, generated.title)
    assert.equal(reset.titleEdited, false)
    assert.equal(reset.userNotes.length, 0)
    assert.ok(reset.sections.every((section) => !section.isEdited))
    assert.deepStrictEqual(changed.userNotes.map((note) => note.text), ['A personal note.'])
  })

  it('handles an empty analysis without inventing confirmed project facts', () => {
    const result = analyzeRequest('')
    const generated = createGeneratedBrief(result)
    const confirmed = generated.sections.flatMap((section) => section.entries).filter((entry) => entry.status === 'confirmed')
    const missing = generated.sections.find((section) => section.id === 'open-decisions')?.entries ?? []
    const markup = render(result, generated, createEditableBrief(generated))

    assert.deepStrictEqual(confirmed, [])
    assert.ok(missing.length > 0)
    assert.match(markup, /Generated brief/u)
    assert.match(markup, /To be confirmed/u)
  })

  it('preserves result and edited brief content when navigating between Review and Brief', () => {
    const result = analyzeRequest('Build a website with 4 pages.')
    const reviewed = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    const edited = workspaceReducer(reviewed, { type: 'brief-section-edited', sectionId: 'overview', changes: { content: 'Custom overview.' } })
    const noted = workspaceReducer(edited, { type: 'brief-note-added', text: 'Call client Monday.' })
    const briefPage = workspaceReducer(noted, { type: 'navigate', page: 'brief' })
    const backToReview = workspaceReducer(briefPage, { type: 'navigate', page: 'review' })

    assert.equal(briefPage.page, 'brief')
    assert.strictEqual(backToReview.result, result)
    assert.equal(backToReview.editableBrief?.sections.find((section) => section.id === 'overview')?.content, 'Custom overview.')
    assert.equal(backToReview.editableBrief?.userNotes[0]?.text, 'Call client Monday.')
    assert.ok(backToReview.generatedBrief)
  })

  it('renders an empty state and preserves the navigation action from Review', () => {
    const empty = render(null, null, null)
    let navigated = false
    const review = renderToStaticMarkup(createElement(AnalysisReviewPage, {
      result: analyzeRequest('Build a website.'),
      onNavigateToBrief: () => { navigated = true },
    }))

    assert.match(empty, /No analysis to build a brief from yet/u)
    assert.match(review, /Open generated brief/u)
    assert.equal(navigated, false)
  })

  it('renders a real checklist with status, progress, and evidence references', () => {
    const result = analyzeRequest('Build a website with 5 pages. The design should look modern.')
    const generated = createGeneratedBrief(result)
    const markup = render(result, generated, createEditableBrief(generated))

    assert.match(markup, /Deliverables checklist/u)
    assert.match(markup, /Filter by status/u)
    assert.match(markup, /completed/u)
    assert.match(markup, /outstanding/u)
    assert.ok(markup.includes(result.confirmedRequirements[0]?.description ?? ''))
    assert.match(markup, /User-added items are separate from analysis requirements/u)
    assert.match(markup, /Source evidence/u)
  })

  it('explains session-only edits, reset scope, and keeps every export action available', () => {
    const result = analyzeRequest('Build a website with 5 pages. The design should look modern.')
    const generated = createGeneratedBrief(result)
    const markup = render(result, generated, createEditableBrief(generated))

    assert.match(markup, /Edits stay in this browser session and are not saved automatically/u)
    assert.match(markup, /Export the workspace before leaving/u)
    assert.match(markup, /Reset brief edits/u)
    assert.match(markup, /Reset restores the generated title and brief section text, and removes working notes\. Checklist and client question edits are kept\./u)
    for (const action of ['Copy brief', 'Copy checklist', 'Copy questions', 'Copy all', 'Download .md', 'Print / Save PDF']) {
      assert.ok(markup.includes(action), `Expected the ${action} action to remain available`)
    }
    assert.match(markup, /class="[^"]*bg-\[#ECECEF\] text-\[#0E0E10\][^"]*"[^>]*>Copy all</u)
  })

  it('gives evidence disclosures comfortable touch areas and visible keyboard focus', () => {
    const result = analyzeRequest('Build a website with 5 pages. The design should look modern.')
    const generated = createGeneratedBrief(result)
    const markup = render(result, generated, createEditableBrief(generated))

    assert.ok(markup.includes('inline-flex min-h-11 w-fit cursor-pointer items-center text-xs font-medium text-navy underline decoration-line-strong underline-offset-2 focus-visible:outline-2'))
    assert.match(markup, /print-hide min-h-11 rounded-md border border-line bg-paper px-2 text-xs/u)
    assert.match(markup, /grid size-11 shrink-0 place-items-center/u)
  })

  it('renders real generated questions in priority groups with reasons and evidence', () => {
    const result = analyzeRequest('Build a modern website quickly.')
    const generated = createGeneratedBrief(result)
    const markup = render(result, generated, createEditableBrief(generated))

    assert.match(markup, /Client questions/u)
    assert.ok(result.questions.length > 0)
    for (const question of result.questions) {
      assert.ok(markup.includes(question.question))
      assert.ok(markup.includes(question.reason))
    }
    const mustHeading = markup.indexOf('id="question-priority-must"')
    const shouldHeading = markup.indexOf('id="question-priority-should"')
    assert.ok(mustHeading >= 0)
    assert.ok(shouldHeading >= 0)
    assert.ok(mustHeading < shouldHeading)
    if (!result.questions.some((question) => question.priority === 'nice-to-have')) {
      assert.ok(!markup.includes('id="question-priority-nice-to-have"'))
    }
    assert.match(markup, /Evidence reference/u)
  })

  it('shows the useful no-questions state for an empty generated question list', () => {
    const result = analyzeRequest('Build a website.')
    const generated = createGeneratedBrief(result)
    const markup = render(result, generated, createEditableBrief(generated), createQuestionWorkspace([]))
    assert.match(markup, /There are no open questions for this analysis/u)
  })
})
