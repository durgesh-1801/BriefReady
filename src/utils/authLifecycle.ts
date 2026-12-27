import type { AuthSessionSnapshot, AuthUser } from './authService.ts'

export type AuthStatus = 'guest-unavailable' | 'loading' | 'unauthenticated' | 'authenticated'

export const AUTH_RECOVERY_SESSION_KEY = 'briefready:auth:recovery'
export const GUEST_SESSION_KEY = 'briefready:guest-session'

export type RootEntryView = 'checking-session' | 'auth' | 'workspace'

export interface RecoveryStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function setGuestSessionFlag(storage: RecoveryStorageLike | null, active: boolean): void {
  if (!storage) return
  try {
    if (active) {
      storage.setItem(GUEST_SESSION_KEY, '1')
    } else {
      storage.removeItem(GUEST_SESSION_KEY)
    }
  } catch {
    // Ignore storage access errors (private browsing/quota).
  }
}

export function hasGuestSessionFlag(storage: RecoveryStorageLike | null): boolean {
  if (!storage) return false
  try {
    return storage.getItem(GUEST_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Pure resolver for the root route (`/`) entry view.
 * Avoids redirect loops and waits for Supabase session restoration before choosing.
 */
export function resolveRootEntryView(params: {
  authStatus: AuthStatus
  isRecoveryMode: boolean
  guestSessionActive: boolean
}): RootEntryView {
  // Password recovery must never expose the workspace prematurely.
  if (params.isRecoveryMode) return 'auth'
  // Wait for Supabase to finish restoring any existing session.
  if (params.authStatus === 'loading') return 'checking-session'
  // Valid authenticated session opens the existing workspace directly.
  if (params.authStatus === 'authenticated') return 'workspace'
  // When Supabase is unavailable (missing/invalid env), preserve local guest mode automatically.
  if (params.authStatus === 'guest-unavailable') return 'workspace'
  // Explicit guest opt-in launches the existing guest workspace without breaking local persistence.
  if (params.guestSessionActive) return 'workspace'
  // Default unauthenticated root entry is auth-first.
  return 'auth'
}

export interface AuthLifecycleState {
  status: AuthStatus
  user: AuthUser | null
  isRecoveryMode: boolean
  error: string | null
}

export function setRecoveryFlag(storage: RecoveryStorageLike | null, active: boolean): void {
  if (!storage) return
  try {
    if (active) {
      storage.setItem(AUTH_RECOVERY_SESSION_KEY, '1')
    } else {
      storage.removeItem(AUTH_RECOVERY_SESSION_KEY)
    }
  } catch {
    // Ignore storage access errors (private browsing/quota).
  }
}

export function hasRecoveryFlag(storage: RecoveryStorageLike | null): boolean {
  if (!storage) return false
  try {
    return storage.getItem(AUTH_RECOVERY_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Only restore recovery mode on refresh when:
 * 1) A valid authenticated session exists from Supabase,
 * 2) The same-tab sessionStorage flag was previously set by a real PASSWORD_RECOVERY event, and
 * 3) The current pathname is exactly /auth/reset-password (never arbitrary query params).
 */
export function shouldRestoreRecoveryMode(
  user: AuthUser | null,
  pathname: string,
  storage: RecoveryStorageLike | null,
): boolean {
  if (!user) return false
  if (pathname !== '/auth/reset-password') return false
  return hasRecoveryFlag(storage)
}

/**
 * Pure transition helper for Supabase auth events (`PASSWORD_RECOVERY`, `SIGNED_IN`,
 * `SIGNED_OUT`, `TOKEN_REFRESHED`). Also clears/sets the recovery flag safely.
 */
export function applyAuthEvent(
  current: AuthLifecycleState,
  snapshot: AuthSessionSnapshot,
  storage: RecoveryStorageLike | null,
): AuthLifecycleState {
  const nextUser = snapshot.user
  const nextStatus: AuthStatus = nextUser ? 'authenticated' : 'unauthenticated'

  if (snapshot.event === 'PASSWORD_RECOVERY') {
    setRecoveryFlag(storage, true)
    return {
      status: nextStatus,
      user: nextUser,
      isRecoveryMode: true,
      error: null,
    }
  }

  if (snapshot.event === 'SIGNED_OUT') {
    setRecoveryFlag(storage, false)
    return {
      status: 'unauthenticated',
      user: null,
      isRecoveryMode: false,
      error: null,
    }
  }

  if (snapshot.event === 'SIGNED_IN') {
    // Preserve recovery mode if Supabase emits SIGNED_IN right after PASSWORD_RECOVERY.
    const keepRecovery = Boolean(nextUser && (current.isRecoveryMode || hasRecoveryFlag(storage)))
    return {
      status: nextStatus,
      user: nextUser,
      isRecoveryMode: keepRecovery,
      error: null,
    }
  }

  if (snapshot.event === 'TOKEN_REFRESHED') {
    return {
      status: nextStatus,
      user: nextUser,
      isRecoveryMode: Boolean(nextUser && current.isRecoveryMode),
      error: null,
    }
  }

  return {
    status: nextStatus,
    user: nextUser,
    isRecoveryMode: Boolean(nextUser && current.isRecoveryMode),
    error: null,
  }
}

/**
 * Decides whether a getSession() completion should be applied.
 * Prevents stale initial getSession() responses from overwriting newer auth events.
 */
export function shouldApplyInitialSession(cancelled: boolean, authEventReceived: boolean): boolean {
  return !cancelled && !authEventReceived
}
