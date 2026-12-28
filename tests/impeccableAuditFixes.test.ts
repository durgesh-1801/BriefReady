import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import type { AnalysisResult } from '../src/engine/types.ts'
import { createEditableBrief, createGeneratedBrief } from '../src/utils/briefDocument.ts'
import { createDeliverablesChecklist } from '../src/utils/deliverablesChecklist.ts'
import { createQuestionWorkspace } from '../src/utils/questionWorkspace.ts'

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full))
    } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
      results.push(full)
    }
  }
  return results
}

describe('impeccable UI audit fixes', () => {
  let vite: ViteDevServer
  let AppShell: ComponentType<{
    activePage: 'new-analysis' | 'review' | 'brief' | null
    saveStatus?: { kind: 'saved'; updatedAt: string }
    authStatus?: 'authenticated' | 'unauthenticated'
    userEmail?: string | null
    activeSectionLabel?: string
    isProjectsActive?: boolean
    onNavigate: () => void
    onOpenProjects?: () => void
    onOpenSignIn?: () => void
    onSignOut?: () => void
    children?: ReactNode
  }>
  let AnalysisReviewPage: ComponentType<{ result: AnalysisResult | null }>
  let GeneratedBriefPage: ComponentType<{
    result: AnalysisResult | null
    generated: ReturnType<typeof createGeneratedBrief>
    editable: ReturnType<typeof createEditableBrief>
    checklist: ReturnType<typeof createDeliverablesChecklist>
    questionWorkspace: ReturnType<typeof createQuestionWorkspace>
    onSectionEdit: () => void
    onTitleEdit: () => void
    onAddNote: () => void
    onEditNote: () => void
    onRemoveNote: () => void
    onReset: () => void
    onToggleChecklistItem: () => void
    onAddChecklistItem: () => void
    onEditChecklistItem: () => void
    onRemoveChecklistItem: () => void
    onEditChecklistNote: () => void
    onEditQuestion: () => void
    onChangeQuestionPriority: () => void
    onToggleQuestionResolved: () => void
    onAddQuestion: () => void
    onRemoveQuestion: () => void
    onResetQuestionWording: () => void
  }>
  let AuthPage: ComponentType<{
    mode: 'sign-in' | 'sign-up' | 'reset-password'
    configured: boolean
    isRecoveryMode: boolean
    isAuthenticated: boolean
    currentEmail?: string | null
    onSwitchMode: () => void
    onSignIn: () => Promise<{ ok: false; message: string }>
    onSignUp: () => Promise<{ ok: false; message: string }>
    onRequestReset: () => Promise<{ ok: false; message: string }>
    onUpdatePassword: () => Promise<{ ok: false; message: string }>
    onAuthenticated: () => void
    onContinueAsGuest: () => void
  }>

  before(async () => {
    vite = await createServer({
      configFile: 'vite.config.ts',
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    })
    const shellMod = await vite.ssrLoadModule('/src/components/AppShell.tsx') as { AppShell: typeof AppShell }
    const reviewMod = await vite.ssrLoadModule('/src/pages/AnalysisReviewPage.tsx') as { AnalysisReviewPage: typeof AnalysisReviewPage }
    const briefMod = await vite.ssrLoadModule('/src/pages/GeneratedBriefPage.tsx') as { GeneratedBriefPage: typeof GeneratedBriefPage }
    const authMod = await vite.ssrLoadModule('/src/pages/AuthPage.tsx') as { AuthPage: typeof AuthPage }
    AppShell = shellMod.AppShell
    AnalysisReviewPage = reviewMod.AnalysisReviewPage
    GeneratedBriefPage = briefMod.GeneratedBriefPage
    AuthPage = authMod.AuthPage
  })

  after(async () => {
    await vite?.close()
  })

  it('removes sub-AA opacity-dimmed placeholders, line references, and resolved question opacity across src/', () => {
    for (const file of collectSourceFiles(resolve('src'))) {
      const content = readFileSync(file, 'utf8')
      assert.doesNotMatch(content, /placeholder:text-\[#8A8A91\]\/60/u, `Unexpected dimmed placeholder in ${file}`)
      assert.doesNotMatch(content, /text-\[#8A8A91\]\/80/u, `Unexpected dimmed line reference in ${file}`)
      assert.doesNotMatch(content, /opacity-65/u, `Unexpected parent opacity-65 in ${file}`)
    }
  })

  it('uses accessible aria-pressed filter buttons instead of an incomplete tablist on AnalysisReviewPage', () => {
    const result = analyzeRequest('Build a 5-page marketing website with a contact form. Launch soon.')
    const html = renderToStaticMarkup(createElement(AnalysisReviewPage, { result }))

    assert.match(html, /role="group"[^>]*aria-label="Filter findings"/u)
    assert.match(html, /aria-pressed="true"/u)
    assert.match(html, /focus-visible:outline-2 focus-visible:outline-offset-\[-2px\] focus-visible:outline-\[#ECECEF\]/u)
    assert.doesNotMatch(html, /role="tablist"/u)
    assert.doesNotMatch(html, /role="tab"/u)
    assert.doesNotMatch(html, /aria-selected=/u)
  })

  it('renders >=24px citation tag targets and clean checklist aria-labels on GeneratedBriefPage', () => {
    const result = analyzeRequest('Build a 5-page marketing website with a contact form. Budget is $5,000.')
    const generated = createGeneratedBrief(result)
    const editable = createEditableBrief(generated)
    const checklist = createDeliverablesChecklist(result)
    const questionWorkspace = createQuestionWorkspace(result.questions)
    const noop = () => undefined

    const html = renderToStaticMarkup(
      createElement(GeneratedBriefPage, {
        result,
        generated,
        editable,
        checklist,
        questionWorkspace,
        onSectionEdit: noop,
        onTitleEdit: noop,
        onAddNote: noop,
        onEditNote: noop,
        onRemoveNote: noop,
        onReset: noop,
        onToggleChecklistItem: noop,
        onAddChecklistItem: noop,
        onEditChecklistItem: noop,
        onRemoveChecklistItem: noop,
        onEditChecklistNote: noop,
        onEditQuestion: noop,
        onChangeQuestionPriority: noop,
        onToggleQuestionResolved: noop,
        onAddQuestion: noop,
        onRemoveQuestion: noop,
        onResetQuestionWording: noop,
      }),
    )

    assert.match(html, /min-h-6 min-w-6 items-center justify-center[^>]*>\[E1\]<\/button>/u)
    assert.doesNotMatch(html, /'Mark' : 'Mark'/u)
    assert.match(html, /aria-label="Mark /u)
  })

  it('shows Saved on mobile while hiding only the timestamp, and keeps sidebar auth buttons >=28px', () => {
    const html = renderToStaticMarkup(
      createElement(
        AppShell,
        {
          activePage: 'brief',
          saveStatus: { kind: 'saved', updatedAt: '2026-12-28T10:00:00.000Z' },
          authStatus: 'authenticated',
          userEmail: 'alice@example.com',
          onNavigate: () => undefined,
          onSignOut: () => undefined,
        },
        createElement('div', null, 'content'),
      ),
    )

    assert.match(html, /<span class="shrink-0 font-mono text-\[11px\] text-\[#4E8A6E\]" role="status" aria-live="polite">Saved<span class="hidden sm:inline">/u)
    assert.match(html, /hidden shrink-0 font-mono text-xs tabular-nums text-\[#8A8A91\] sm:block/u)
    const shellSource = readFileSync(resolve('src/components/AppShell.tsx'), 'utf8')
    assert.match(shellSource, /inline-flex min-h-7 items-center[^>]*>\s*Sign out/u)
    assert.match(shellSource, /inline-flex min-h-7 items-center[^>]*>\s*Sign in for cloud sync/u)

    const projectsMobileHtml = renderToStaticMarkup(
      createElement(
        AppShell,
        {
          activePage: null,
          activeSectionLabel: 'Projects',
          isProjectsActive: true,
          authStatus: 'unauthenticated',
          userEmail: null,
          onNavigate: () => undefined,
          onOpenProjects: () => undefined,
        },
        createElement('div', null, 'content'),
      ),
    )
    assert.match(projectsMobileHtml, /hidden lg:block shrink-0 font-mono text-\[11px\] text-\[#8A8A91\]">Projects/u)
  })

  it('bumps AuthPage footer link targets to >=32px and hides Continue as Guest when already authenticated', () => {
    const baseProps = {
      configured: true,
      onSwitchMode: () => undefined,
      onSignIn: async () => ({ ok: false as const, message: '' }),
      onSignUp: async () => ({ ok: false as const, message: '' }),
      onRequestReset: async () => ({ ok: false as const, message: '' }),
      onUpdatePassword: async () => ({ ok: false as const, message: '' }),
      onAuthenticated: () => undefined,
      onContinueAsGuest: () => undefined,
    }

    const signedOutHtml = renderToStaticMarkup(
      createElement(AuthPage, {
        ...baseProps,
        mode: 'sign-in',
        isRecoveryMode: false,
        isAuthenticated: false,
      }),
    )
    assert.match(signedOutHtml, /min-h-8 items-center[^>]*>Create account<\/button>/u)
    assert.match(signedOutHtml, /min-h-8 items-center[^>]*>Forgot password\?<\/button>/u)
    assert.match(signedOutHtml, /Continue as Guest/u)

    const recoveryHtml = renderToStaticMarkup(
      createElement(AuthPage, {
        ...baseProps,
        mode: 'reset-password',
        isRecoveryMode: true,
        isAuthenticated: true,
        currentEmail: 'alice@example.com',
      }),
    )
    assert.doesNotMatch(recoveryHtml, /Continue as Guest/u)
  })

  it('documents the shipped dark theme palette in DESIGN.md', () => {
    const designDoc = readFileSync(resolve('DESIGN.md'), 'utf8')
    assert.match(designDoc, /canvas:\s*"#0E0E10"/u)
    assert.match(designDoc, /paper:\s*"#141417"/u)
    assert.match(designDoc, /ink:\s*"#ECECEF"/u)
    assert.doesNotMatch(designDoc, /#f6f5f1/iu)
    assert.doesNotMatch(designDoc, /#344d67/iu)
  })

  it('places base :focus-visible rules inside @layer base so utility outline overrides win', () => {
    const css = readFileSync(resolve('src/styles/index.css'), 'utf8')
    assert.match(css, /@layer base\s*\{[\s\S]*?button:focus-visible[\s\S]*?outline-offset:\s*2px/u)
  })
})
