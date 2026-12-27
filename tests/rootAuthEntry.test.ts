import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import {
  GUEST_SESSION_KEY,
  hasGuestSessionFlag,
  resolveRootEntryView,
  setGuestSessionFlag,
  type RecoveryStorageLike,
} from '../src/utils/authLifecycle.ts'

function createMemorySessionStorage(): RecoveryStorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
  }
}

describe('root route auth-first entry behavior', () => {
  it('shows checking-session while auth is still restoring so neither auth nor workspace flashes', () => {
    assert.equal(
      resolveRootEntryView({ authStatus: 'loading', isRecoveryMode: false, guestSessionActive: false }),
      'checking-session',
    )
    assert.equal(
      resolveRootEntryView({ authStatus: 'loading', isRecoveryMode: false, guestSessionActive: true }),
      'checking-session',
    )
  })

  it('shows auth-first view to unauthenticated visitors until they opt into guest mode', () => {
    assert.equal(
      resolveRootEntryView({ authStatus: 'unauthenticated', isRecoveryMode: false, guestSessionActive: false }),
      'auth',
    )
    assert.equal(
      resolveRootEntryView({ authStatus: 'unauthenticated', isRecoveryMode: false, guestSessionActive: true }),
      'workspace',
    )
  })

  it('routes authenticated users directly to the workspace and always prioritizes auth over guest flag', () => {
    assert.equal(
      resolveRootEntryView({ authStatus: 'authenticated', isRecoveryMode: false, guestSessionActive: false }),
      'workspace',
    )
    assert.equal(
      resolveRootEntryView({ authStatus: 'authenticated', isRecoveryMode: false, guestSessionActive: true }),
      'workspace',
    )
  })

  it('keeps password recovery in the auth view and never exposes the workspace prematurely', () => {
    assert.equal(
      resolveRootEntryView({ authStatus: 'authenticated', isRecoveryMode: true, guestSessionActive: true }),
      'auth',
    )
    assert.equal(
      resolveRootEntryView({ authStatus: 'loading', isRecoveryMode: true, guestSessionActive: false }),
      'auth',
    )
  })

  it('preserves local guest workspace automatically when Supabase env vars are unavailable', () => {
    assert.equal(
      resolveRootEntryView({ authStatus: 'guest-unavailable', isRecoveryMode: false, guestSessionActive: false }),
      'workspace',
    )
  })

  it('persists and clears guest session opt-in flag safely via sessionStorage', () => {
    const storage = createMemorySessionStorage()
    assert.equal(hasGuestSessionFlag(storage), false)
    assert.equal(hasGuestSessionFlag(null), false)

    setGuestSessionFlag(storage, true)
    assert.equal(storage.getItem(GUEST_SESSION_KEY), '1')
    assert.equal(hasGuestSessionFlag(storage), true)

    setGuestSessionFlag(storage, false)
    assert.equal(storage.getItem(GUEST_SESSION_KEY), null)
    assert.equal(hasGuestSessionFlag(storage), false)
  })

  describe('AuthPage Continue as Guest rendering', () => {
    let vite: ViteDevServer
    let AuthPage: ComponentType<{
      mode: 'sign-in' | 'sign-up' | 'reset-password'
      configured: boolean
      isRecoveryMode: boolean
      isAuthenticated: boolean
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
      const mod = await vite.ssrLoadModule('/src/pages/AuthPage.tsx') as { AuthPage: typeof AuthPage }
      AuthPage = mod.AuthPage
    })

    after(async () => {
      await vite?.close()
    })

    it('renders Sign In, Create account, and a clearly visible Continue as Guest button', () => {
      const html = renderToStaticMarkup(
        createElement(AuthPage, {
          mode: 'sign-in',
          configured: true,
          isRecoveryMode: false,
          isAuthenticated: false,
          onSwitchMode: () => undefined,
          onSignIn: async () => ({ ok: false, message: '' }),
          onSignUp: async () => ({ ok: false, message: '' }),
          onRequestReset: async () => ({ ok: false, message: '' }),
          onUpdatePassword: async () => ({ ok: false, message: '' }),
          onAuthenticated: () => undefined,
          onContinueAsGuest: () => undefined,
        }),
      )
      assert.match(html, /Sign in/u)
      assert.match(html, /Create account/u)
      assert.match(html, /Continue as Guest/u)
      assert.match(html, /local browser storage/iu)
    })
  })
})
