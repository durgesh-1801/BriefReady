import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import type { AnalysisResult } from '../src/engine/types.ts'
import { initialWorkspaceState, workspaceReducer } from '../src/utils/workspaceState.ts'
import { buildSourceTextParts } from '../src/utils/sourceHighlights.ts'

interface ReviewProps {
  result: AnalysisResult | null
}

describe('analysis review workspace', () => {
  let vite: ViteDevServer
  let AnalysisReviewPage: ComponentType<ReviewProps>

  before(async () => {
    vite = await createServer({
      configFile: 'vite.config.ts',
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    })
    const module = await vite.ssrLoadModule('/src/pages/AnalysisReviewPage.tsx') as { AnalysisReviewPage: ComponentType<ReviewProps> }
    AnalysisReviewPage = module.AnalysisReviewPage
  })

  after(async () => {
    await vite?.close()
  })

  function render(result: AnalysisResult | null): string {
    return renderToStaticMarkup(createElement(AnalysisReviewPage, { result }))
  }

  it('renders the empty review state', () => {
    const markup = render(null)
    assert.match(markup, /No analysis to review yet/u)
    assert.match(markup, /Run an analysis from the New analysis page/u)
  })

  it('renders real requirement data and counts from an analysis result', () => {
    const result = analyzeRequest('Build a website with 4 pages and a contact form. The design should look modern.')
    const markup = render(result)

    assert.match(markup, new RegExp(`>${result.confirmedRequirements.length}<`, 'u'))
    assert.match(markup, new RegExp(`>${result.unclearRequirements.length}<`, 'u'))
    assert.match(markup, new RegExp(`>${result.missingDecisions.length}<`, 'u'))
    assert.match(markup, new RegExp(`${result.readiness.percentage}%`, 'u'))
    assert.match(markup, /Readiness indicates how many applicable decisions are clearly addressed/u)
    assert.match(markup, /not project approval or a guarantee that delivery is ready to begin/u)
    assert.match(markup, new RegExp(`>${result.contradictions.length}<`, 'u'))
    for (const requirement of [...result.confirmedRequirements, ...result.unclearRequirements]) {
      assert.ok(markup.includes(requirement.description))
      assert.ok(markup.includes(requirement.reason))
      for (const evidence of requirement.evidence) assert.ok(markup.includes(evidence.quote))
    }
  })

  it('states that missing decisions were not mentioned and renders no fabricated evidence quote', () => {
    const result = analyzeRequest('Build a website.')
    const markup = render(result)
    const missingSection = markup.match(/<section id="missing-requirements"[\s\S]*?<\/section>/u)?.[0]

    assert.ok(missingSection)
    assert.match(missingSection, /not mentioned in the original request/u)
    assert.doesNotMatch(missingSection, /Inspect in original request|Exact quote validated/u)
    assert.ok(result.missingDecisions.every((requirement) => requirement.evidence.length === 0))
  })

  it('renders both statements and the human review message for potential contradictions', () => {
    const result = analyzeRequest('The website should have 5 pages. The website should have 7 pages.')
    const markup = render(result)

    assert.equal(result.contradictions.length, 1)
    assert.match(markup, /Potential contradictions/u)
    assert.match(markup, /Human review required/u)
    assert.ok(markup.includes(result.contradictions[0]?.first.statement ?? ''))
    assert.ok(markup.includes(result.contradictions[0]?.second.statement ?? ''))
    assert.ok(markup.includes(result.contradictions[0]?.explanation ?? ''))
  })

  it('preserves the original Unicode source and highlights the validated UTF-16 span', () => {
    const request = '🚀 Build a café website with 4 pages.'
    const result = analyzeRequest(request)
    const markup = render(result)
    const quantity = result.confirmedRequirements.find((requirement) => requirement.description === '4 pages')

    assert.equal(result.originalRequest, request)
    assert.ok(quantity)
    const evidence = quantity.evidence[0]
    assert.equal(request.slice(evidence.start, evidence.end), evidence.quote)
    assert.match(markup, /id="source-evidence-/u)
    assert.match(markup, /<mark[^>]*>4 pages<\/mark>/u)
    assert.match(markup, /🚀/u)
    assert.match(markup, /café/u)
  })

  it('renders source content as escaped text rather than HTML', () => {
    const request = '<img src=x onerror=alert(1)> Build a website with 4 pages.'
    const markup = render(analyzeRequest(request))

    assert.match(markup, /&lt;img src=x onerror=alert\(1\)&gt;/u)
    assert.doesNotMatch(markup, /<img src=x/u)
  })

  it('does not present an invalid stored quote as source evidence', () => {
    const result = analyzeRequest('Build a website with 4 pages.')
    const requirement = result.confirmedRequirements.find((item) => item.description === 'website')
    assert.ok(requirement)
    requirement.evidence[0].quote = '<script>unsupported</script>'

    const markup = render(result)
    assert.match(markup, /Evidence validation failed/u)
    assert.match(markup, /Stored quote is hidden/u)
    assert.doesNotMatch(markup, /unsupported/u)
  })

  it('splits overlapping evidence safely and reconstructs every source character exactly', () => {
    const original = '🚀 Build a website with 4 pages.'
    const start = original.indexOf('website')
    const overlap = original.indexOf('website with 4')
    const evidence = [
      { quote: 'website with 4', start, end: start + 'website with 4'.length, sourceReference: 'a' },
      { quote: 'with 4 pages', start: overlap + 'website '.length, end: overlap + 'website with 4 pages'.length, sourceReference: 'b' },
    ]
    const parts = buildSourceTextParts(original, evidence)

    assert.equal(parts.map((part) => part.text).join(''), original)
    assert.ok(parts.some((part) => part.highlighted && part.evidenceIds.length === 1))
    assert.ok(parts.filter((part) => part.highlighted).length > 1)
  })

  it('ignores invalid or approximate spans without changing source text', () => {
    const original = 'Website 4 pages.'
    const parts = buildSourceTextParts(original, [
      { quote: 'Website', start: -1, end: 6, sourceReference: 'negative' },
      { quote: '4 pages!', start: 8, end: 16, sourceReference: 'approximate' },
    ])

    assert.equal(parts.map((part) => part.text).join(''), original)
    assert.ok(parts.every((part) => !part.highlighted))
  })

  it('retains the full result when navigation returns to New Analysis', () => {
    const result = analyzeRequest('Build a website with 4 pages.')
    const reviewed = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    const returned = workspaceReducer(reviewed, { type: 'navigate', page: 'new-analysis' })

    assert.equal(returned.page, 'new-analysis')
    assert.strictEqual(returned.result, result)
    assert.equal(returned.result?.originalRequest, result.originalRequest)
  })

  it('pluralizes line count and places overlapping evidence tags at each span end', () => {
    const singleLine = analyzeRequest("Need a 5-page portfolio site for my photography on WordPress by 30 Jan. I'll send the photos.")
    const markup = render(singleLine)

    assert.match(markup, /1 line ·/u)
    assert.doesNotMatch(markup, /1 lines ·/u)
    assert.match(markup, /<mark[^>]*>5-<\/mark><\/span><span><span id="source-evidence-9-13"[^>]*><\/span><mark[^>]*>page<\/mark><span[^>]*>E6<\/span>/u)
    assert.match(markup, /<mark[^>]*>portfolio site<\/mark><span[^>]*>E4<\/span>/u)
    assert.match(markup, /<mark[^>]*> for my photography<\/mark><span[^>]*>E5<\/span>/u)
    assert.match(markup, />E4<\/span><span[^>]*>E5<\/span>/u)
  })

  it('keeps the source anchor when a highlighted span starts with a newline', () => {
    const result = analyzeRequest('Build a\nwebsite.')
    const website = result.confirmedRequirements.find((item) => item.description === 'website')
    assert.ok(website)
    const start = result.originalRequest.indexOf('\nwebsite')
    const end = start + '\nwebsite'.length
    website.evidence[0] = {
      quote: '\nwebsite',
      start,
      end,
      sourceReference: website.evidence[0]!.sourceReference,
    }

    const markup = render(result)
    assert.match(markup, new RegExp(`id="source-evidence-${start}-${end}"`, 'u'))
  })
})
