import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFile } from 'node:fs/promises'
import {
  formatRoutePath,
  LOCAL_PROJECT_ID,
  navigateToPath,
  normalizePathname,
  parseRoute,
  readBrowserRoute,
  routeToWorkspacePage,
  subscribeToPopState,
  workspacePageToRoute,
  type AppRoute,
  type WindowNavigationLike,
} from '../src/utils/router.ts'
import { initialWorkspaceState, workspaceReducer } from '../src/utils/workspaceState.ts'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'

function createFakeWindow(initialPath: string): WindowNavigationLike & {
  stack: string[]
  triggerPopState: (path: string) => void
  listenerCount: () => number
} {
  const stack = [initialPath]
  const listeners = new Set<() => void>()
  const win = {
    stack,
    location: { pathname: initialPath },
    history: {
      pushState(_data: unknown, _unused: string, url?: string | URL | null) {
        const next = String(url ?? '/')
        stack.push(next)
        win.location.pathname = next
      },
      replaceState(_data: unknown, _unused: string, url?: string | URL | null) {
        const next = String(url ?? '/')
        stack[stack.length - 1] = next
        win.location.pathname = next
      },
    },
    addEventListener(_type: 'popstate', listener: () => void) {
      listeners.add(listener)
    },
    removeEventListener(_type: 'popstate', listener: () => void) {
      listeners.delete(listener)
    },
    triggerPopState(path: string) {
      win.location.pathname = path
      for (const listener of listeners) listener()
    },
    listenerCount() {
      return listeners.size
    },
  }
  return win
}

describe('History API router', () => {
  it('parses all required routes and normalizes trailing slashes, queries, and hashes', () => {
    const validId = '00000000-0000-4000-8000-000000000123'
    assert.deepStrictEqual(parseRoute('/'), { name: 'new-analysis' })
    assert.deepStrictEqual(parseRoute('/projects'), { name: 'projects' })
    assert.deepStrictEqual(parseRoute('/projects/'), { name: 'projects' })
    assert.deepStrictEqual(parseRoute(`/projects/${validId}/review`), {
      name: 'project-review',
      projectId: validId,
    })
    assert.deepStrictEqual(parseRoute(`/projects/${validId}/brief/`), {
      name: 'project-brief',
      projectId: validId,
    })
    assert.deepStrictEqual(parseRoute('/projects/local/review'), {
      name: 'project-review',
      projectId: 'local',
    })
    assert.deepStrictEqual(parseRoute('/share/tok_XYZ-99?from=mail#top'), {
      name: 'share',
      token: 'tok_XYZ-99',
    })
    assert.equal(normalizePathname('projects/local/review/'), '/projects/local/review')
  })

  it('decodes and encodes dynamic segments safely and enforces UUID project IDs', () => {
    const validId = '00000000-0000-4000-8000-000000000456'
    assert.deepStrictEqual(parseRoute(`/projects/${validId}/review`), { name: 'project-review', projectId: validId })
    assert.equal(parseRoute('/projects/client%20brief%201/review').name, 'not-found')
    assert.equal(parseRoute('/projects/not-a-uuid/review').name, 'not-found')
    assert.equal(formatRoutePath({ name: 'project-review', projectId: validId }), `/projects/${validId}/review`)
    assert.equal(formatRoutePath({ name: 'share', token: 'a+b/c' }), '/share/a%2Bb%2Fc')
  })

  it('maps invalid, malformed, and traversal-like paths to not-found', () => {
    for (const invalid of [
      '/unknown',
      '/projects/only-id',
      '/projects/id/settings',
      '/projects//review',
      '/projects/../review',
      '/projects/a%2Fb/review',
      '/share',
      '/share/%E0%A4%A',
      '/share/%20',
      '/share/..',
      '/share/a/extra',
    ]) {
      assert.equal(parseRoute(invalid).name, 'not-found', `Expected ${invalid} to be not-found`)
    }
  })

  it('supports pushState, replaceState, direct loading, and popstate back/forward subscriptions', () => {
    const id1 = '00000000-0000-4000-8000-000000000001'
    const id2 = '00000000-0000-4000-8000-000000000002'
    const win = createFakeWindow(`/projects/${id1}/brief`)
    assert.deepStrictEqual(readBrowserRoute(win), { name: 'project-brief', projectId: id1 })

    const seen: AppRoute[] = []
    const unsubscribe = subscribeToPopState((route) => seen.push(route), win)
    assert.equal(win.listenerCount(), 1)

    const pushed = navigateToPath(`/projects/${id2}/review`, {}, win)
    assert.deepStrictEqual(pushed, { name: 'project-review', projectId: id2 })
    assert.deepStrictEqual(win.stack, [`/projects/${id1}/brief`, `/projects/${id2}/review`])

    // Navigating to the same path does not create duplicate history entries.
    navigateToPath(`/projects/${id2}/review`, {}, win)
    assert.equal(win.stack.length, 2)

    const replaced = navigateToPath('/projects', { replace: true }, win)
    assert.deepStrictEqual(replaced, { name: 'projects' })
    assert.deepStrictEqual(win.stack, [`/projects/${id1}/brief`, '/projects'])

    win.triggerPopState('/share/token-42')
    win.triggerPopState('/')
    assert.deepStrictEqual(seen, [
      { name: 'share', token: 'token-42' },
      { name: 'new-analysis' },
    ])

    unsubscribe()
    assert.equal(win.listenerCount(), 0)
  })

  it('stays compatible with existing workspace page navigation and reducer state', () => {
    assert.deepStrictEqual(workspacePageToRoute('new-analysis'), { name: 'new-analysis' })
    assert.deepStrictEqual(workspacePageToRoute('review'), { name: 'project-review', projectId: LOCAL_PROJECT_ID })
    assert.deepStrictEqual(workspacePageToRoute('brief'), { name: 'project-brief', projectId: LOCAL_PROJECT_ID })

    assert.equal(routeToWorkspacePage({ name: 'new-analysis' }), 'new-analysis')
    assert.equal(routeToWorkspacePage({ name: 'project-review', projectId: 'p1' }), 'review')
    assert.equal(routeToWorkspacePage({ name: 'project-brief', projectId: 'p1' }), 'brief')
    assert.equal(routeToWorkspacePage({ name: 'projects' }), null)
    assert.equal(routeToWorkspacePage({ name: 'share', token: 't1' }), null)
    assert.equal(routeToWorkspacePage({ name: 'not-found', pathname: '/nope' }), null)

    const result = analyzeRequest('Build a website with 4 pages.')
    const reviewed = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result })
    assert.equal(formatRoutePath(workspacePageToRoute(reviewed.page)), '/projects/local/review')
    const briefed = workspaceReducer(reviewed, { type: 'navigate', page: 'brief' })
    assert.equal(formatRoutePath(workspacePageToRoute(briefed.page)), '/projects/local/brief')
  })

  it('configures a Vercel SPA fallback rewrite to /index.html', async () => {
    const raw = await readFile(new URL('../vercel.json', import.meta.url), 'utf8')
    const config = JSON.parse(raw) as { rewrites?: Array<{ source?: string; destination?: string }> }
    assert.ok(Array.isArray(config.rewrites))
    assert.ok(config.rewrites.some((rule) => rule.source === '/(.*)' && rule.destination === '/index.html'))
  })
})
