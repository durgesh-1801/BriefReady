import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { focusRequestError } from '../src/utils/focusRequestError.ts'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'

interface NewAnalysisPageProps {
  request: string
  error: string | null
  isAnalyzing: boolean
  hasResult: boolean
  onRequestChange: (request: string) => void
  onSelectSample: (request: string) => void
  onClear: () => void
  onAnalyze: () => void
}

describe('new analysis page accessibility', () => {
  let vite: ViteDevServer
  let NewAnalysisPage: ComponentType<NewAnalysisPageProps>

  before(async () => {
    vite = await createServer({
      configFile: 'vite.config.ts',
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    })
    const module = await vite.ssrLoadModule('/src/pages/NewAnalysisPage.tsx') as {
      NewAnalysisPage: ComponentType<NewAnalysisPageProps>
    }
    NewAnalysisPage = module.NewAnalysisPage
  })

  after(async () => {
    await vite?.close()
  })

  function render(request: string, error: string): string {
    return renderToStaticMarkup(createElement(NewAnalysisPage, {
      request,
      error,
      isAnalyzing: false,
      hasResult: false,
      onRequestChange: () => undefined,
      onSelectSample: () => undefined,
      onClear: () => undefined,
      onAnalyze: () => undefined,
    }))
  }

  it('marks only invalid request input as invalid, not an engine error', () => {
    const engineError = render('Build a website.', 'The request could not be analyzed. Please try again.')
    const inputError = render('   ', "The request contains only whitespace. Add the client's request text to continue.")

    assert.match(engineError, /aria-invalid="false"/u)
    assert.match(inputError, /aria-invalid="true"/u)
  })

  it('makes failure feedback focusable and gives a direct recovery cue', () => {
    const markup = render('Build a website.', 'The request could not be analyzed. Please try again.')

    assert.match(markup, /id="request-error" role="alert" tabindex="-1"/u)
    assert.match(markup, /Your original request is preserved above\. Review it and try again\./u)
    assert.match(markup, /aria-describedby="request-count request-error"/u)
  })

  it('moves focus to the request error message when an error is available', () => {
    let focused = false
    const target = { focus: () => { focused = true } }
    focusRequestError('Request failed.', target)
    assert.equal(focused, true)

    focused = false
    focusRequestError(null, target)
    assert.equal(focused, false)
  })

  it('gives invalid request errors a direct correction path', () => {
    const markup = render('   ', "The request contains only whitespace. Add the client's request text to continue.")
    assert.match(markup, /Correct the request above and submit it again\./u)
  })
})
