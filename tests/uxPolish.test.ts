import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { createEditableBrief, createGeneratedBrief } from '../src/utils/briefDocument.ts'
import { createDeliverablesChecklist } from '../src/utils/deliverablesChecklist.ts'
import { deriveDefaultProjectName } from '../src/utils/projectRecord.ts'
import { createQuestionWorkspace } from '../src/utils/questionWorkspace.ts'

describe('BriefReady v1.0 final UX polish', () => {
  describe('deriveDefaultProjectName word-boundary truncation', () => {
    it('trims at a word boundary instead of cutting mid-word', () => {
      const request = 'Build a SaaS analytics dashboard with user roles, Stripe billing, and CSV exports.'
      const name = deriveDefaultProjectName(request, 'web-application')
      assert.equal(name, 'Build a SaaS analytics dashboard with user roles, Stripe')
      assert.ok(name.length <= 60)
      assert.ok(!name.endsWith('bil'))
    })

    it('strips trailing punctuation left right before a truncation boundary', () => {
      const request = 'Build an ecommerce store with payment gateway, multi-currency, inventory tracking'
      const name = deriveDefaultProjectName(request, 'website')
      assert.ok(name.length <= 60)
      assert.ok(!/[,;:]$/u.test(name))
    })

    it('handles unusually long single words safely within the 60-character limit', () => {
      const longWord = 'a'.repeat(85)
      const name = deriveDefaultProjectName(longWord, 'general-software')
      assert.equal(name.length, 60)
    })

    it('preserves short lines and cuts cleanly when char 60 lands right before a space', () => {
      assert.equal(deriveDefaultProjectName('Simple portfolio website'), 'Simple portfolio website')
      const exactBoundary = `${'word '.repeat(12)}extra`
      const name = deriveDefaultProjectName(exactBoundary)
      assert.ok(name.length <= 60)
      assert.equal(name, 'word '.repeat(12).trimEnd())
    })
  })

  describe('cloud vs guest empty state and brief subtitle SSR', () => {
    let vite: ViteDevServer
    let ProjectsPage: ComponentType<{
      projects: []
      corruptedCount: number
      warnings: []
      loadError: null
      activeProjectId: null
      storageMode?: 'local-guest' | 'cloud'
      userEmail?: string | null
      onCreateProject: () => Promise<void>
      onOpenProject: () => void
      onRenameProject: () => Promise<void>
      onDeleteProject: () => Promise<void>
      onStartNewAnalysis: () => void
    }>
    let GeneratedBriefPage: ComponentType<Record<string, unknown>>

    before(async () => {
      vite = await createServer({
        configFile: 'vite.config.ts',
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'error',
      })
      const projectsMod = await vite.ssrLoadModule('/src/pages/ProjectsPage.tsx') as { ProjectsPage: typeof ProjectsPage }
      const briefMod = await vite.ssrLoadModule('/src/pages/GeneratedBriefPage.tsx') as { GeneratedBriefPage: typeof GeneratedBriefPage }
      ProjectsPage = projectsMod.ProjectsPage
      GeneratedBriefPage = briefMod.GeneratedBriefPage
    })

    after(async () => {
      await vite?.close()
    })

    it('shows cloud-specific empty state in cloud mode and preserves local guest empty state', () => {
      const common = {
        projects: [] as [],
        corruptedCount: 0,
        warnings: [] as [],
        loadError: null,
        activeProjectId: null,
        onCreateProject: async () => undefined,
        onOpenProject: () => undefined,
        onRenameProject: async () => undefined,
        onDeleteProject: async () => undefined,
        onStartNewAnalysis: () => undefined,
      }

      const cloudHtml = renderToStaticMarkup(
        createElement(ProjectsPage, { ...common, storageMode: 'cloud', userEmail: 'alice@example.com' }),
      )
      assert.match(cloudHtml, /No cloud projects yet/u)
      assert.match(cloudHtml, /Supabase account/u)
      assert.doesNotMatch(cloudHtml, /No local projects yet/u)
      assert.doesNotMatch(cloudHtml, /local guest workspace in this browser/iu)

      const guestHtml = renderToStaticMarkup(
        createElement(ProjectsPage, { ...common, storageMode: 'local-guest' }),
      )
      assert.match(guestHtml, /No local projects yet/u)
      assert.match(guestHtml, /local guest workspace in this browser/iu)
    })

    it('shows truthful Generated Brief subtitle for cloud, persisted guest, and unpersisted sessions', () => {
      const result = analyzeRequest('Build a 5-page marketing website with contact form.')
      const generated = createGeneratedBrief(result)
      const editable = createEditableBrief(generated)
      const checklist = createDeliverablesChecklist(result)
      const questionWorkspace = createQuestionWorkspace(result.questions)
      const noop = () => undefined

      const baseProps = {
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
      }

      const cloudHtml = renderToStaticMarkup(
        createElement(GeneratedBriefPage, { ...baseProps, storageMode: 'cloud', hasPersistedProject: true }),
      )
      assert.match(cloudHtml, /Changes autosave to your private Supabase workspace/u)
      assert.doesNotMatch(cloudHtml, /not saved automatically/iu)

      const guestPersistedHtml = renderToStaticMarkup(
        createElement(GeneratedBriefPage, { ...baseProps, storageMode: 'local-guest', hasPersistedProject: true }),
      )
      assert.match(guestPersistedHtml, /Changes autosave locally in this browser only/u)
      assert.doesNotMatch(guestPersistedHtml, /Supabase/u)

      const sessionOnlyHtml = renderToStaticMarkup(
        createElement(GeneratedBriefPage, { ...baseProps, storageMode: 'local-guest', hasPersistedProject: false }),
      )
      assert.match(sessionOnlyHtml, /not saved automatically/iu)
    })
  })
})
