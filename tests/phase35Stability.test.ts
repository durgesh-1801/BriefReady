import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { AnalysisRunner } from '../src/utils/analysisRunner.ts'
import { AutosaveQueue } from '../src/utils/autosaveQueue.ts'
import { createMemoryStorage, LocalStorageProjectRepository, RepositoryError } from '../src/utils/projectRepository.ts'
import {
  navigateToProjectsSequentially,
  persistAnalysisResult,
  resolveClearWorkspaceDecision,
  shouldCreateNewProjectOnReanalysis,
} from '../src/utils/workspaceActions.ts'

describe('Phase 3.5 production stability remediation', () => {
  describe('P1-1 & P1-4: atomic analysis persistence and immutable originalRequest', () => {
    it('creates a separate project atomically when originalRequest changes on an analyzed project and preserves the original', async () => {
      const repo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      const originalReq = 'Build a 5-page marketing website with contact form.'
      const originalRes = analyzeRequest(originalReq)

      const first = await persistAnalysisResult({
        activeProject: null,
        originalRequest: originalReq,
        projectName: 'Original Website',
        analysisContext: {},
        patch: { originalRequest: originalReq, draftRequest: originalReq, analysisResult: originalRes },
        createProject: (input) => repo.create(input),
        saveNow: (id, rev, patch) => repo.update({ id, expectedRevision: rev, patch }),
      })

      assert.equal(first.createdNewProject, true)
      assert.ok(first.project)
      assert.equal(first.project.originalRequest, originalReq)
      assert.equal(first.project.revision, 1)

      const modifiedReq = 'Build a SaaS dashboard with billing and team roles.'
      const modifiedRes = analyzeRequest(modifiedReq)
      assert.equal(shouldCreateNewProjectOnReanalysis(first.project, modifiedReq), true)

      const second = await persistAnalysisResult({
        activeProject: first.project,
        originalRequest: modifiedReq,
        projectName: 'New SaaS Dashboard',
        analysisContext: {},
        patch: { originalRequest: modifiedReq, draftRequest: modifiedReq, analysisResult: modifiedRes },
        createProject: (input) => repo.create(input),
        saveNow: (id, rev, patch) => repo.update({ id, expectedRevision: rev, patch }),
      })

      assert.equal(second.createdNewProject, true)
      assert.ok(second.project)
      assert.notEqual(second.project.id, first.project.id)
      assert.equal(second.project.originalRequest, modifiedReq)

      // Original project must remain completely intact and unmodified.
      const reloadedOriginal = await repo.getById(first.project.id)
      assert.equal(reloadedOriginal?.originalRequest, originalReq)
      assert.equal(reloadedOriginal?.draftRequest, originalReq)
      assert.equal(reloadedOriginal?.revision, 1)
      assert.equal((await repo.list()).projects.length, 2)
    })

    it('isolates draftRequest on pending autosave via transformPending while preserving unrelated edits', async () => {
      type TestPatch = { draftRequest: string; originalRequest: string; note: string }
      const flushed: TestPatch[] = []
      const queue = new AutosaveQueue<TestPatch>({
        debounceMs: 50,
        execute: async (patch) => {
          flushed.push(patch)
          return true
        },
      })

      queue.schedule({
        draftRequest: 'Build a completely different SaaS app.',
        originalRequest: 'Build a website.',
        note: 'Unrelated brief note to preserve',
      })
      queue.transformPending((patch) => ({
        ...patch,
        draftRequest: 'Build a website.',
        originalRequest: 'Build a website.',
      }))

      assert.equal(await queue.flush(), true)
      assert.deepEqual(flushed, [{
        draftRequest: 'Build a website.',
        originalRequest: 'Build a website.',
        note: 'Unrelated brief note to preserve',
      }])
    })

    it('passes restorePreviousDraftRequest when re-analyzing with a modified originalRequest', async () => {
      const repo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      const originalReq = 'Build a 5-page marketing website.'
      const originalRes = analyzeRequest(originalReq)
      const originalProject = await repo.create({
        name: 'Original',
        draftRequest: originalReq,
        initialData: { originalRequest: originalReq, draftRequest: originalReq, analysisResult: originalRes },
      })

      let capturedRestoreDraft: string | undefined
      const newReq = 'Build a mobile booking application for salons.'
      const newRes = analyzeRequest(newReq)
      const out = await persistAnalysisResult({
        activeProject: originalProject,
        originalRequest: newReq,
        projectName: 'Booking App',
        analysisContext: {},
        patch: { originalRequest: newReq, draftRequest: newReq, analysisResult: newRes },
        createProject: async (input, options) => {
          capturedRestoreDraft = options?.restorePreviousDraftRequest
          return repo.create(input)
        },
        saveNow: (id, rev, patch) => repo.update({ id, expectedRevision: rev, patch }),
      })

      assert.equal(out.createdNewProject, true)
      assert.equal(capturedRestoreDraft, originalReq)
      const reloadedOld = await repo.getById(originalProject.id)
      assert.equal(reloadedOld?.draftRequest, originalReq)
      assert.equal(reloadedOld?.originalRequest, originalReq)
      assert.equal(reloadedOld?.analysisResult?.originalRequest, originalReq)
      assert.equal(out.project?.draftRequest, newReq)
      assert.equal(out.project?.originalRequest, newReq)
    })

    it('updates the existing project in place when originalRequest is unchanged', async () => {
      const repo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      const req = 'Build a portfolio website with 3 pages.'
      const res = analyzeRequest(req)

      const created = await repo.create({
        name: 'Portfolio',
        draftRequest: req,
        initialData: { originalRequest: req, draftRequest: req, analysisResult: res },
      })

      assert.equal(shouldCreateNewProjectOnReanalysis(created, req), false)

      let createCalled = false
      const updated = await persistAnalysisResult({
        activeProject: created,
        originalRequest: req,
        projectName: 'Portfolio',
        analysisContext: { domainProfile: 'portfolio' },
        patch: { originalRequest: req, draftRequest: req, analysisResult: res, analysisContext: { domainProfile: 'portfolio' } },
        createProject: async (input) => {
          createCalled = true
          return repo.create(input)
        },
        saveNow: (id, rev, patch) => repo.update({ id, expectedRevision: rev, patch }),
      })

      assert.equal(createCalled, false)
      assert.equal(updated.createdNewProject, false)
      assert.equal(updated.project?.id, created.id)
      assert.equal(updated.project?.revision, 2)
    })

    it('leaves zero empty project shells when atomic creation fails', async () => {
      const repo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      const req = 'Build an ecommerce store.'
      let saveNowCalls = 0

      await assert.rejects(
        () => persistAnalysisResult({
          activeProject: null,
          originalRequest: req,
          projectName: 'Ecommerce',
          analysisContext: {},
          patch: { originalRequest: req, draftRequest: req, analysisResult: analyzeRequest(req) },
          createProject: async () => {
            throw new RepositoryError('network-error', 'Connection lost')
          },
          saveNow: async (id, rev, patch) => {
            saveNowCalls += 1
            return repo.update({ id, expectedRevision: rev, patch })
          },
        }),
        (err: unknown) => err instanceof RepositoryError && err.code === 'network-error',
      )

      assert.equal(saveNowCalls, 0)
      assert.equal((await repo.list()).projects.length, 0)
    })

    it('awaits flushPendingSave() strictly before refreshList() during project navigation', async () => {
      const events: string[] = []
      const flushed = await navigateToProjectsSequentially({
        hasActiveProject: true,
        flushPendingSave: async () => {
          events.push('flush-start')
          await new Promise((r) => setTimeout(r, 15))
          events.push('flush-end')
          return true
        },
        refreshList: async () => {
          events.push('refresh')
        },
      })
      assert.equal(flushed, true)
      assert.deepEqual(events, ['flush-start', 'flush-end', 'refresh'])
    })

    it('handles unexpected analysis engine exceptions cleanly via AnalysisRunner', async () => {
      const runner = new AnalysisRunner(() => {
        throw new Error('Unexpected parser crash')
      })
      const outcome = await runner.run('Build a website for my studio.')
      assert.equal(outcome.status, 'error')
      assert.match(outcome.message, /could not be analyzed/iu)
      assert.equal(runner.isRunning, false)
    })
  })

  describe('P1-3: Clear operation flush and discard protection', () => {
    it('flushes pending saves before clearing and proceeds when save succeeds', async () => {
      let flushCalls = 0
      const decision = await resolveClearWorkspaceDecision({
        hasActiveProject: true,
        hasUnsavedChanges: true,
        forceDiscard: false,
        flushPendingSave: async () => {
          flushCalls += 1
          return true
        },
      })
      assert.equal(flushCalls, 1)
      assert.equal(decision, 'cleared')
    })

    it('refuses to silently discard unsaved data when flushing fails and allows explicit discard', async () => {
      const decision = await resolveClearWorkspaceDecision({
        hasActiveProject: true,
        hasUnsavedChanges: true,
        forceDiscard: false,
        flushPendingSave: async () => false,
      })
      assert.equal(decision, 'confirm-discard')

      const forced = await resolveClearWorkspaceDecision({
        hasActiveProject: true,
        hasUnsavedChanges: true,
        forceDiscard: true,
        flushPendingSave: async () => false,
      })
      assert.equal(forced, 'cleared')
    })

    it('never allows Clear to proceed automatically during a revision conflict even with an empty autosave queue', async () => {
      let flushCalled = false
      const decision = await resolveClearWorkspaceDecision({
        hasActiveProject: true,
        hasUnsavedChanges: false,
        hasConflict: true,
        forceDiscard: false,
        flushPendingSave: async () => {
          flushCalled = true
          return true
        },
      })
      assert.equal(decision, 'confirm-discard')
      assert.equal(flushCalled, false)

      const forced = await resolveClearWorkspaceDecision({
        hasActiveProject: true,
        hasUnsavedChanges: false,
        hasConflict: true,
        forceDiscard: true,
        flushPendingSave: async () => true,
      })
      assert.equal(forced, 'cleared')
    })
  })

  describe('P1-2, P2-1, and P2-2: ProjectsPage openError, vercel.json security headers, and ErrorBoundary', () => {
    let vite: ViteDevServer
    let ProjectsPage: ComponentType<{
      projects: []
      corruptedCount: number
      warnings: []
      loadError: null
      openError?: string | null
      onRetryOpenProject?: () => void
      onDismissOpenError?: () => void
      activeProjectId: null
      onCreateProject: () => Promise<void>
      onOpenProject: () => void
      onRenameProject: () => Promise<void>
      onDeleteProject: () => Promise<void>
      onStartNewAnalysis: () => void
    }>
    let ErrorBoundaryFallback: ComponentType<{
      onReload: () => void
      onReturnHome?: () => void
    }>

    before(async () => {
      vite = await createServer({
        configFile: 'vite.config.ts',
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'error',
      })
      const projectsMod = await vite.ssrLoadModule('/src/pages/ProjectsPage.tsx') as { ProjectsPage: typeof ProjectsPage }
      const errorMod = await vite.ssrLoadModule('/src/components/ErrorBoundary.tsx') as { ErrorBoundaryFallback: typeof ErrorBoundaryFallback }
      ProjectsPage = projectsMod.ProjectsPage
      ErrorBoundaryFallback = errorMod.ErrorBoundaryFallback
    })

    after(async () => {
      await vite?.close()
    })

    it('renders visible openError banner with Retry and Dismiss actions on ProjectsPage', () => {
      const html = renderToStaticMarkup(
        createElement(ProjectsPage, {
          projects: [],
          corruptedCount: 0,
          warnings: [],
          loadError: null,
          openError: 'Could not save pending changes to the current project.',
          onRetryOpenProject: () => undefined,
          onDismissOpenError: () => undefined,
          activeProjectId: null,
          onCreateProject: async () => undefined,
          onOpenProject: () => undefined,
          onRenameProject: async () => undefined,
          onDeleteProject: async () => undefined,
          onStartNewAnalysis: () => undefined,
        }),
      )
      assert.match(html, /Could not save pending changes to the current project\./u)
      assert.match(html, /Retry/u)
      assert.match(html, /Dismiss/u)
    })

    it('renders dark-theme ErrorBoundary fallback with Reload action and no sensitive stack details', () => {
      const html = renderToStaticMarkup(
        createElement(ErrorBoundaryFallback, {
          onReload: () => undefined,
          onReturnHome: () => undefined,
        }),
      )
      assert.match(html, /Something went wrong/u)
      assert.match(html, /Reload BriefReady/u)
      assert.match(html, /Return to home/u)
      assert.doesNotMatch(html, /sb_secret|service_role|Error:|at /iu)
    })

    it('configures HTTP security headers and Supabase-compatible CSP alongside SPA rewrites in vercel.json', () => {
      const raw = readFileSync(resolve('vercel.json'), 'utf8')
      const config = JSON.parse(raw) as {
        headers?: { source: string; headers: { key: string; value: string }[] }[]
        rewrites?: { source: string; destination: string }[]
      }

      assert.ok(config.rewrites?.some((r) => r.source === '/(.*)' && r.destination === '/index.html'))
      const headerList = config.headers?.find((h) => h.source === '/(.*)')?.headers ?? []
      const map = new Map(headerList.map((h) => [h.key, h.value]))

      assert.equal(map.get('X-Content-Type-Options'), 'nosniff')
      assert.equal(map.get('X-Frame-Options'), 'DENY')
      assert.equal(map.get('Referrer-Policy'), 'strict-origin-when-cross-origin')

      const csp = map.get('Content-Security-Policy') ?? ''
      assert.match(csp, /default-src 'self'/u)
      assert.match(csp, /script-src 'self'/u)
      assert.match(csp, /img-src 'self' data:/u)
      assert.match(csp, /connect-src[^;]*https:\/\/\*\.supabase\.co/u)
      assert.match(csp, /connect-src[^;]*wss:\/\/\*\.supabase\.co/u)
      assert.match(csp, /frame-ancestors 'none'/u)
      assert.match(csp, /object-src 'none'/u)
    })
  })
})
