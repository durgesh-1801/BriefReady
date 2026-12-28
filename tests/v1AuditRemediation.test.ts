import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'

describe('v1.0 production audit remediation', () => {
  let vite: ViteDevServer
  let AppShell: ComponentType<{
    activePage: 'new-analysis' | 'review' | 'brief' | null
    hasResult?: boolean
    onNavigate: (page: 'new-analysis' | 'review' | 'brief') => void
    children?: ReactNode
  }>
  let ProjectsPage: ComponentType<{
    projects: {
      id: string
      name: string
      storageMode: 'cloud'
      createdAt: string
      updatedAt: string
      revision: number
      hasAnalysis: boolean
      projectType: 'website'
      readinessPercentage: number
      clarificationReadinessPercentage: number
      clarificationCount: number
      analysisStale: boolean
      quarantinedEvidenceCount: number
    }[]
    corruptedCount: number
    warnings: []
    loadError: null
    activeProjectId: null
    storageMode: 'cloud'
    userEmail: string
    onCreateProject: () => Promise<void>
    onOpenProject: () => void
    onRenameProject: () => Promise<void>
    onDeleteProject: () => Promise<void>
    onStartNewAnalysis: () => void
  }>

  before(async () => {
    vite = await createServer({
      configFile: 'vite.config.ts',
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    })
    const shellMod = await vite.ssrLoadModule('/src/components/AppShell.tsx') as { AppShell: typeof AppShell }
    const projectsMod = await vite.ssrLoadModule('/src/pages/ProjectsPage.tsx') as { ProjectsPage: typeof ProjectsPage }
    AppShell = shellMod.AppShell
    ProjectsPage = projectsMod.ProjectsPage
  })

  after(async () => {
    await vite?.close()
  })

  it('uses two columns at lg and three columns at xl with min-w-0 protections on ProjectsPage', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectsPage, {
        projects: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Project One',
            storageMode: 'cloud',
            createdAt: '2026-12-27T12:00:00.000Z',
            updatedAt: '2026-12-27T12:00:00.000Z',
            revision: 1,
            hasAnalysis: true,
            projectType: 'website',
            readinessPercentage: 50,
            clarificationReadinessPercentage: 50,
            clarificationCount: 0,
            analysisStale: false,
            quarantinedEvidenceCount: 0,
          },
        ],
        corruptedCount: 0,
        warnings: [],
        loadError: null,
        activeProjectId: null,
        storageMode: 'cloud',
        userEmail: 'alice@example.com',
        onCreateProject: async () => undefined,
        onOpenProject: () => undefined,
        onRenameProject: async () => undefined,
        onDeleteProject: async () => undefined,
        onStartNewAnalysis: () => undefined,
      }),
    )

    assert.match(html, /grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3/u)
    assert.doesNotMatch(html, /lg:grid-cols-3/u)
    assert.match(html, /mt-auto min-w-0 pt-4/u)
  })

  it('renders concise mobile nav labels with full aria-labels and preserves desktop labels', () => {
    const html = renderToStaticMarkup(
      createElement(
        AppShell,
        {
          activePage: 'brief',
          hasResult: true,
          onNavigate: () => undefined,
        },
        createElement('div', null, 'content'),
      ),
    )

    // Concise mobile labels with full accessible labels for screen readers.
    assert.match(html, /aria-label="New analysis"[^>]*><span[^>]*><span>New<\/span><\/span>/u)
    assert.match(html, /aria-label="Analysis review"[^>]*><span[^>]*><span>Review<\/span><\/span>/u)
    assert.match(html, /aria-label="Generated brief" aria-current="page"[^>]*><span[^>]*><span>Brief<\/span><\/span>/u)
    // No horizontal scroll rail on mobile nav.
    assert.doesNotMatch(html, /scrollbar-subtle flex gap-1 overflow-x-auto/u)
    // Full desktop sidebar labels preserved.
    assert.match(html, /<span>New analysis<\/span>/u)
    assert.match(html, /<span>Analysis review<\/span>/u)
    assert.match(html, /<span>Generated brief<\/span>/u)
  })

  it('uses full-opacity muted text for sidebar version label (WCAG AA compliant)', () => {
    const html = renderToStaticMarkup(
      createElement(
        AppShell,
        {
          activePage: 'new-analysis',
          onNavigate: () => undefined,
        },
        createElement('div', null, 'content'),
      ),
    )

    assert.match(html, /text-\[#8A8A91\]">v1\.1\.0/u)
    assert.doesNotMatch(html, /text-\[#8A8A91\]\/70">v1\.1\.0/u)
  })

  it('includes a minimal SPA robots.txt without private routes or invented sitemap URLs', () => {
    const robots = readFileSync(resolve('public/robots.txt'), 'utf8')
    assert.match(robots, /^User-agent:\s*\*/mu)
    assert.match(robots, /^Allow:\s*\/$/mu)
    assert.doesNotMatch(robots, /Sitemap:/iu)
    assert.doesNotMatch(robots, /\/projects|\/auth|\/share/iu)
  })
})
