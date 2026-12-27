import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'

describe('mobile account indicator and sign-out control in AppShell', () => {
  let vite: ViteDevServer
  let AppShell: ComponentType<{
    activePage: 'new-analysis' | 'review' | 'brief' | null
    activeSectionLabel?: string
    authStatus?: 'guest-unavailable' | 'loading' | 'unauthenticated' | 'authenticated'
    userEmail?: string | null
    onNavigate: (page: 'new-analysis' | 'review' | 'brief') => void
    onOpenProjects?: () => void
    onOpenSignIn?: () => void
    onSignOut?: () => void
    supabaseEnvState?: { status: 'configured'; config: { url: string; anonKey: string } }
    children?: ReactNode
  }>

  before(async () => {
    vite = await createServer({
      configFile: 'vite.config.ts',
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    })
    const mod = await vite.ssrLoadModule('/src/components/AppShell.tsx') as { AppShell: typeof AppShell }
    AppShell = mod.AppShell
  })

  after(async () => {
    await vite?.close()
  })

  it('renders an accessible mobile account menu trigger (lg:hidden) only for authenticated users', () => {
    const html = renderToStaticMarkup(
      createElement(AppShell, {
        activePage: null,
        activeSectionLabel: 'Projects',
        authStatus: 'authenticated',
        userEmail: 'alice@example.com',
        supabaseEnvState: { status: 'configured', config: { url: 'https://example.supabase.co', anonKey: 'sb_publishable_example_123456' } },
        onNavigate: () => undefined,
        onOpenProjects: () => undefined,
        onSignOut: () => undefined,
      }, createElement('div', null, 'content')),
    )

    assert.match(html, /aria-label="Account menu for alice@example\.com"/u)
    assert.match(html, /aria-haspopup="menu"/u)
    assert.match(html, /aria-expanded="false"/u)
    assert.match(html, /aria-controls="mobile-account-menu"/u)
    assert.match(html, /relative lg:hidden/u)
    // Desktop sidebar sign-out remains intact.
    assert.match(html, /Cloud · alice@example\.com/u)
    assert.match(html, /Sign out/u)
  })

  it('hides the mobile account menu trigger for unauthenticated and guest users', () => {
    const unauthHtml = renderToStaticMarkup(
      createElement(AppShell, {
        activePage: 'new-analysis',
        authStatus: 'unauthenticated',
        userEmail: null,
        supabaseEnvState: { status: 'configured', config: { url: 'https://example.supabase.co', anonKey: 'sb_publishable_example_123456' } },
        onNavigate: () => undefined,
        onOpenProjects: () => undefined,
        onOpenSignIn: () => undefined,
      }, createElement('div', null, 'content')),
    )
    assert.doesNotMatch(unauthHtml, /aria-label="Account menu/u)
    assert.doesNotMatch(unauthHtml, /mobile-account-menu/u)

    const guestHtml = renderToStaticMarkup(
      createElement(AppShell, {
        activePage: 'new-analysis',
        authStatus: 'guest-unavailable',
        userEmail: null,
        onNavigate: () => undefined,
        onOpenProjects: () => undefined,
      }, createElement('div', null, 'content')),
    )
    assert.doesNotMatch(guestHtml, /aria-label="Account menu/u)
    assert.doesNotMatch(guestHtml, /mobile-account-menu/u)
  })

  it('hides the mobile section label on extra-small screens when authenticated to prevent header overflow', () => {
    const html = renderToStaticMarkup(
      createElement(AppShell, {
        activePage: null,
        activeSectionLabel: 'Projects',
        authStatus: 'authenticated',
        userEmail: 'alice@example.com',
        onNavigate: () => undefined,
        onOpenProjects: () => undefined,
        onSignOut: () => undefined,
      }, createElement('div', null, 'content')),
    )
    assert.match(html, /hidden sm:block/u)
  })
})
