import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { createEditableBrief, createGeneratedBrief, editBriefSection, editBriefTitle, addUserBriefNote } from '../src/utils/briefDocument.ts'
import { createDeliverablesChecklist, toggleChecklistItem, addUserChecklistItem } from '../src/utils/deliverablesChecklist.ts'
import {
  addUserQuestion,
  changeWorkspaceQuestionPriority,
  createQuestionWorkspace,
  editWorkspaceQuestion,
  toggleWorkspaceQuestionResolved,
} from '../src/utils/questionWorkspace.ts'
import {
  copyTextWithFallback,
  downloadMarkdownFile,
  formatAllWorkspaceMarkdown,
  formatChecklistMarkdown,
  formatProjectBriefMarkdown,
  formatQuestionsMarkdown,
  requestBrowserPrint,
  safeMarkdownFilename,
  type WorkspaceExportInput,
} from '../src/utils/workspaceExport.ts'

function makeWorkspaceExportInput(): WorkspaceExportInput {
  const result = analyzeRequest('The website should have 5 pages. The website should have 7 pages. Use WordPress.')
  const generated = createGeneratedBrief(result)
  const brief = addUserBriefNote(
    editBriefSection(editBriefTitle(createEditableBrief(generated), 'Café — Client brief'), 'overview', {
      heading: 'Project overview — edited',
      content: 'Client notes and 🧭 scope stay exactly as edited.',
    }),
    'User note: confirm café menu photos ☕.',
  )
  const checklist = createDeliverablesChecklist(result)
  const firstItem = checklist.items[0]
  assert.ok(firstItem)
  const completedChecklist = toggleChecklistItem(checklist, firstItem.id)
  const fullChecklist = addUserChecklistItem(completedChecklist, 'Prepare a review copy', 'unclear')
  const questions = createQuestionWorkspace(result.questions)
  const firstQuestion = questions.items[0]
  assert.ok(firstQuestion)
  const editedQuestion = changeWorkspaceQuestionPriority(
    editWorkspaceQuestion(questions, firstQuestion.id, 'Which page count should the brief use?'),
    firstQuestion.id,
    'nice-to-have',
  )
  const resolvedQuestions = toggleWorkspaceQuestionResolved(editedQuestion, firstQuestion.id)
  const withUserQuestion = addUserQuestion(resolvedQuestions, 'Who approves the café copy?', 'must')
  return { result, brief, checklist: fullChecklist, questions: withUserQuestion }
}

describe('workspace export', () => {
  it('formats the current edited brief, source evidence and user notes as Markdown', () => {
    const input = makeWorkspaceExportInput()
    const markdown = formatProjectBriefMarkdown(input.brief, input.result.originalRequest)

    assert.match(markdown, /^# Café — Client brief/mu)
    assert.match(markdown, /## Project overview — edited/u)
    assert.match(markdown, /Client notes and 🧭 scope stay exactly as edited\./u)
    assert.match(markdown, /User note: confirm café menu photos ☕\./u)
    assert.match(markdown, /Source quote:/u)
  })

  it('exports checklist completion state, statuses, user rows and notes', () => {
    const input = makeWorkspaceExportInput()
    const first = input.checklist.items[0]
    assert.ok(first)
    const markdown = formatChecklistMarkdown(input.checklist, input.result.originalRequest)

    assert.ok(markdown.includes(`- [x] [${first.status.toLocaleUpperCase('en-US')}] ${first.description} (Analysis)`))
    assert.match(markdown, /Prepare a review copy \(User-added\)/u)
    assert.match(markdown, /- \[ \] \[UNCLEAR\]/u)
  })

  it('exports question priority groups, wording, resolution, reason and evidence', () => {
    const input = makeWorkspaceExportInput()
    const markdown = formatQuestionsMarkdown(input)

    assert.match(markdown, /## Must/u)
    assert.match(markdown, /## Nice to have/u)
    assert.match(markdown, /- \[x\] Which page count should the brief use\?/u)
    assert.match(markdown, /Original generated wording:/u)
    assert.match(markdown, /Who approves the café copy\?/u)
    assert.match(markdown, /Reason:/u)
    assert.match(markdown, /Source quote:/u)
  })

  it('includes all current workspace sections and preserves the exact Unicode source request', () => {
    const input = makeWorkspaceExportInput()
    const markdown = formatAllWorkspaceMarkdown(input)

    assert.match(markdown, /## Confirmed scope and deliverables/u)
    assert.match(markdown, /## Open decisions/u)
    assert.match(markdown, /## Important clarification notes/u)
    assert.match(markdown, /# Deliverables checklist/u)
    assert.match(markdown, /# Client questions/u)
    assert.ok(markdown.includes(input.result.originalRequest))
    assert.match(markdown, /The website should have 5 pages\. The website should have 7 pages\./u)
  })

  it('creates safe, bounded Markdown filenames including reserved device-name handling', () => {
    assert.equal(safeMarkdownFilename('../../CON'), 'brief-con.md')
    assert.equal(safeMarkdownFilename('Café / Client Brief'), 'cafe-client-brief.md')
    assert.equal(safeMarkdownFilename('中文 🚀'), 'briefready-project-brief.md')
    assert.match(safeMarkdownFilename('a'.repeat(120)), /^a{80}\.md$/u)
    assert.doesNotMatch(safeMarkdownFilename('../some/path'), /[/\\]/u)
  })

  it('downloads a UTF-8 Markdown Blob using the safe filename', async () => {
    let savedFilename = ''
    let savedBlob: Blob | undefined
    const markdown = '# Café 🧭\n\nEdited section.'
    const filename = downloadMarkdownFile(markdown, '../../Café', {
      save: (name, blob) => {
        savedFilename = name
        savedBlob = blob
      },
    })

    assert.equal(filename, 'cafe.md')
    assert.equal(savedFilename, filename)
    assert.ok(savedBlob)
    assert.match(savedBlob.type, /text\/markdown;charset=utf-8/u)
    assert.equal(await savedBlob.text(), markdown)
  })

  it('uses the Clipboard API first and falls back only when needed', async () => {
    let copied = ''
    let fallbackCalls = 0
    const primary = await copyTextWithFallback('brief text', {
      writeText: async (text) => { copied = text },
    }, () => {
      fallbackCalls += 1
      return true
    })

    assert.deepStrictEqual(primary, { copied: true, method: 'clipboard' })
    assert.equal(copied, 'brief text')
    assert.equal(fallbackCalls, 0)

    const fallback = await copyTextWithFallback('fallback text', {
      writeText: async () => { throw new Error('denied') },
    }, (text) => {
      fallbackCalls += 1
      return text === 'fallback text'
    })
    assert.deepStrictEqual(fallback, { copied: true, method: 'fallback' })
    assert.equal(fallbackCalls, 1)
  })

  it('returns an actionable failure when both clipboard methods fail', async () => {
    const result = await copyTextWithFallback('text', undefined, () => false)
    assert.deepStrictEqual(result, {
      copied: false,
      message: 'Copy was not available. Check browser clipboard permissions and try again.',
    })
  })

  it('requests the native browser print dialog and reports thrown failures', () => {
    let calls = 0
    assert.equal(requestBrowserPrint(() => { calls += 1 }), true)
    assert.equal(calls, 1)
    assert.equal(requestBrowserPrint(() => { throw new Error('blocked') }), false)
  })

  it('contains A4 print rules, hides controls and preserves document structure', async () => {
    const css = await readFile(new URL('../src/styles/index.css', import.meta.url), 'utf8')

    assert.match(css, /@media print/u)
    assert.match(css, /size:\s*A4/u)
    assert.match(css, /\.workspace-sidebar[\s\S]*?\.print-hide[\s\S]*?display:\s*none\s*!important/u)
    assert.match(css, /\.print-only\s*\{\s*display:\s*block\s*!important/u)
    assert.match(css, /break-inside:\s*avoid-page/u)
    assert.match(css, /break-after:\s*avoid-page/u)
    assert.match(css, /\.print-main/u)
  })
})
