import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  applyAuthEvent,
  AUTH_RECOVERY_SESSION_KEY,
  hasRecoveryFlag,
  setRecoveryFlag,
  shouldApplyInitialSession,
  shouldRestoreRecoveryMode,
  type AuthLifecycleState,
  type AuthStatus,
  type RecoveryStorageLike,
} from '../utils/authLifecycle.ts'
import {
  createSupabaseAuthAdapter,
  type AuthAdapter,
  type AuthOutcome,
  type AuthUser,
} from '../utils/authService.ts'
import { supabaseClient } from '../utils/supabaseClient.ts'

export {
  applyAuthEvent,
  AUTH_RECOVERY_SESSION_KEY,
  hasRecoveryFlag,
  setRecoveryFlag,
  shouldApplyInitialSession,
  shouldRestoreRecoveryMode,
  type AuthLifecycleState,
  type AuthStatus,
  type RecoveryStorageLike,
}

function getDefaultSessionStorage(): RecoveryStorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null
    return window.sessionStorage
  } catch {
    return null
  }
}

export interface UseAuthResult {
  status: AuthStatus
  user: AuthUser | null
  isRecoveryMode: boolean
  error: string | null
  clearError: () => void
  signIn: (email: string, password: string) => Promise<AuthOutcome<AuthUser>>
  signUp: (email: string, password: string) => Promise<AuthOutcome<{ user: AuthUser | null; needsEmailConfirmation: boolean }>>
  signOut: () => Promise<AuthOutcome>
  requestPasswordReset: (email: string) => Promise<AuthOutcome>
  updatePassword: (newPassword: string) => Promise<AuthOutcome>
}

export interface UseAuthOptions {
  onPasswordRecovery?: () => void
  onUserChange?: (nextUserId: string | null, previousUserId: string | null) => void
}

export function useAuth(customAdapter?: AuthAdapter | null, options?: UseAuthOptions): UseAuthResult {
  const onPasswordRecovery = options?.onPasswordRecovery
  const onUserChange = options?.onUserChange
  const adapter = useMemo<AuthAdapter | null>(() => {
    if (customAdapter !== undefined) return customAdapter
    return supabaseClient ? createSupabaseAuthAdapter(supabaseClient) : null
  }, [customAdapter])

  const [lifecycle, setLifecycle] = useState<AuthLifecycleState>(() => ({
    status: adapter ? 'loading' : 'guest-unavailable',
    user: null,
    isRecoveryMode: false,
    error: null,
  }))

  useEffect(() => {
    if (!adapter) return
    let cancelled = false
    let authEventReceived = false
    let lastUserId: string | null = null
    const sessionStorage = getDefaultSessionStorage()

    const notifyUserChange = (nextUser: AuthUser | null) => {
      const nextId = nextUser?.id ?? null
      if (nextId !== lastUserId) {
        const previousId = lastUserId
        lastUserId = nextId
        onUserChange?.(nextId, previousId)
      }
    }

    // Subscribe BEFORE getSession() so no auth event is missed, and guard
    // getSession() so it can never overwrite a newer auth event.
    const unsubscribe = adapter.onAuthStateChange((snapshot) => {
      if (cancelled) return
      authEventReceived = true
      setLifecycle((prev) => applyAuthEvent(prev, snapshot, sessionStorage))
      notifyUserChange(snapshot.user)
      if (snapshot.event === 'PASSWORD_RECOVERY') {
        onPasswordRecovery?.()
      }
    })

    adapter.getSession().then((outcome) => {
      if (!shouldApplyInitialSession(cancelled, authEventReceived)) return
      if (outcome.ok) {
        const pathname = typeof window !== 'undefined' ? window.location.pathname : '/'
        const restoreRecovery = shouldRestoreRecoveryMode(outcome.data, pathname, sessionStorage)
        if (!outcome.data) {
          setRecoveryFlag(sessionStorage, false)
        }
        setLifecycle({
          status: outcome.data ? 'authenticated' : 'unauthenticated',
          user: outcome.data,
          isRecoveryMode: restoreRecovery,
          error: null,
        })
        notifyUserChange(outcome.data)
      } else {
        setLifecycle({
          status: 'unauthenticated',
          user: null,
          isRecoveryMode: false,
          error: outcome.message,
        })
        notifyUserChange(null)
      }
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [adapter, onPasswordRecovery, onUserChange])

  const clearError = useCallback(() => {
    setLifecycle((prev) => (prev.error === null ? prev : { ...prev, error: null }))
  }, [])

  const signIn = useCallback(async (email: string, password: string): Promise<AuthOutcome<AuthUser>> => {
    if (!adapter) return { ok: false, message: 'Cloud authentication is not configured in this environment.' }
    setLifecycle((prev) => ({ ...prev, error: null }))
    const outcome = await adapter.signIn(email, password)
    if (outcome.ok) {
      setRecoveryFlag(getDefaultSessionStorage(), false)
      setLifecycle({
        status: 'authenticated',
        user: outcome.data,
        isRecoveryMode: false,
        error: null,
      })
    } else {
      setLifecycle((prev) => ({ ...prev, error: outcome.message }))
    }
    return outcome
  }, [adapter])

  const signUp = useCallback(async (email: string, password: string) => {
    if (!adapter) return { ok: false as const, message: 'Cloud authentication is not configured in this environment.' }
    setLifecycle((prev) => ({ ...prev, error: null }))
    const outcome = await adapter.signUp(email, password)
    if (outcome.ok) {
      if (outcome.data.user && !outcome.data.needsEmailConfirmation) {
        setRecoveryFlag(getDefaultSessionStorage(), false)
        setLifecycle({
          status: 'authenticated',
          user: outcome.data.user,
          isRecoveryMode: false,
          error: null,
        })
      }
    } else {
      setLifecycle((prev) => ({ ...prev, error: outcome.message }))
    }
    return outcome
  }, [adapter])

  const signOut = useCallback(async (): Promise<AuthOutcome> => {
    if (!adapter) return { ok: true, data: undefined }
    setLifecycle((prev) => ({ ...prev, error: null }))
    const outcome = await adapter.signOut()
    if (outcome.ok) {
      setRecoveryFlag(getDefaultSessionStorage(), false)
      setLifecycle({
        status: 'unauthenticated',
        user: null,
        isRecoveryMode: false,
        error: null,
      })
    } else {
      setLifecycle((prev) => ({ ...prev, error: outcome.message }))
    }
    return outcome
  }, [adapter])

  const requestPasswordReset = useCallback(async (email: string): Promise<AuthOutcome> => {
    if (!adapter) return { ok: false, message: 'Cloud authentication is not configured in this environment.' }
    setLifecycle((prev) => ({ ...prev, error: null }))
    const redirectTo = typeof window !== 'undefined'
      ? `${window.location.origin}/auth/reset-password`
      : '/auth/reset-password'
    const outcome = await adapter.requestPasswordReset(email, redirectTo)
    if (!outcome.ok) setLifecycle((prev) => ({ ...prev, error: outcome.message }))
    return outcome
  }, [adapter])

  const updatePassword = useCallback(async (newPassword: string): Promise<AuthOutcome> => {
    if (!adapter) return { ok: false, message: 'Cloud authentication is not configured in this environment.' }
    setLifecycle((prev) => ({ ...prev, error: null }))
    const outcome = await adapter.updatePassword(newPassword)
    if (outcome.ok) {
      setRecoveryFlag(getDefaultSessionStorage(), false)
      setLifecycle((prev) => ({ ...prev, isRecoveryMode: false, error: null }))
    } else {
      setLifecycle((prev) => ({ ...prev, error: outcome.message }))
    }
    return outcome
  }, [adapter])

  return {
    status: lifecycle.status,
    user: lifecycle.user,
    isRecoveryMode: lifecycle.isRecoveryMode,
    error: lifecycle.error,
    clearError,
    signIn,
    signUp,
    signOut,
    requestPasswordReset,
    updatePassword,
  }
}
