import type { SupabaseClient } from '@supabase/supabase-js'

export interface AuthUser {
  id: string
  email: string
}

export interface AuthResult<T = void> {
  ok: true
  data: T
}

export interface AuthFailure {
  ok: false
  message: string
  code?: 'invalid-credentials' | 'rate-limited' | 'network-error' | 'weak-password' | 'unknown'
}

export type AuthOutcome<T = void> = AuthResult<T> | AuthFailure

export interface AuthSessionSnapshot {
  user: AuthUser | null
  event?: string
}

export interface AuthAdapter {
  getSession(): Promise<AuthOutcome<AuthUser | null>>
  signIn(email: string, password: string): Promise<AuthOutcome<AuthUser>>
  signUp(email: string, password: string): Promise<AuthOutcome<{ user: AuthUser | null; needsEmailConfirmation: boolean }>>
  signOut(): Promise<AuthOutcome>
  requestPasswordReset(email: string, redirectTo: string): Promise<AuthOutcome>
  updatePassword(newPassword: string): Promise<AuthOutcome>
  onAuthStateChange(listener: (snapshot: AuthSessionSnapshot) => void): () => void
}

const MIN_PASSWORD_LENGTH = 8
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u

export function validateEmail(email: string): { valid: true; email: string } | { valid: false; message: string } {
  const trimmed = email.trim().toLowerCase()
  if (!trimmed) return { valid: false, message: 'Enter your email address.' }
  if (trimmed.length > 254 || !EMAIL_PATTERN.test(trimmed)) {
    return { valid: false, message: 'Enter a valid email address.' }
  }
  return { valid: true, email: trimmed }
}

export function validatePassword(
  password: string,
  options: { isSignUpOrReset?: boolean } = {},
): { valid: true } | { valid: false; message: string } {
  if (!password) return { valid: false, message: 'Enter your password.' }
  if (options.isSignUpOrReset && !password.trim()) {
    return { valid: false, message: 'Password cannot be blank or spaces only.' }
  }
  if (options.isSignUpOrReset && password.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` }
  }
  if (password.length > 256) {
    return { valid: false, message: 'Password is too long.' }
  }
  return { valid: true }
}

export function mapAuthError(error: unknown): AuthFailure {
  const raw = typeof error === 'object' && error !== null && 'message' in error
    ? String((error as { message: unknown }).message)
    : ''
  const lower = raw.toLowerCase()

  if (lower.includes('invalid login credentials') || lower.includes('invalid credentials')) {
    return { ok: false, code: 'invalid-credentials', message: 'Email or password is incorrect.' }
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return { ok: false, code: 'rate-limited', message: 'Too many attempts. Please wait a moment and try again.' }
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return { ok: false, code: 'network-error', message: 'Network error. Check your internet connection and try again.' }
  }
  if (lower.includes('password') && (lower.includes('weak') || lower.includes('short') || lower.includes('characters'))) {
    return { ok: false, code: 'weak-password', message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` }
  }
  if (lower.includes('email not confirmed')) {
    return { ok: false, code: 'invalid-credentials', message: 'Confirm your email address using the link sent to your inbox before signing in.' }
  }
  if (lower.includes('user already registered')) {
    return { ok: false, code: 'unknown', message: 'An account with this email already exists. Try signing in instead.' }
  }
  return { ok: false, code: 'unknown', message: raw || 'Authentication failed. Please try again.' }
}

export function createSupabaseAuthAdapter(client: SupabaseClient): AuthAdapter {
  const toUser = (user: { id: string; email?: string | null } | null | undefined): AuthUser | null => {
    if (!user?.id) return null
    return { id: user.id, email: user.email ?? '' }
  }

  return {
    async getSession() {
      try {
        const { data, error } = await client.auth.getSession()
        if (error) return mapAuthError(error)
        return { ok: true, data: toUser(data.session?.user) }
      } catch (error) {
        return mapAuthError(error)
      }
    },

    async signIn(email, password) {
      const emailCheck = validateEmail(email)
      if (!emailCheck.valid) return { ok: false, message: emailCheck.message }
      const passwordCheck = validatePassword(password)
      if (!passwordCheck.valid) return { ok: false, message: passwordCheck.message }

      try {
        const { data, error } = await client.auth.signInWithPassword({
          email: emailCheck.email,
          password,
        })
        if (error) return mapAuthError(error)
        const user = toUser(data.user)
        if (!user) return { ok: false, message: 'Sign-in did not return an authenticated user.' }
        return { ok: true, data: user }
      } catch (error) {
        return mapAuthError(error)
      }
    },

    async signUp(email, password) {
      const emailCheck = validateEmail(email)
      if (!emailCheck.valid) return { ok: false, message: emailCheck.message }
      const passwordCheck = validatePassword(password, { isSignUpOrReset: true })
      if (!passwordCheck.valid) return { ok: false, message: passwordCheck.message }

      try {
        const { data, error } = await client.auth.signUp({
          email: emailCheck.email,
          password,
        })
        if (error) return mapAuthError(error)
        const user = toUser(data.user)
        const needsEmailConfirmation = !data.session
        return { ok: true, data: { user, needsEmailConfirmation } }
      } catch (error) {
        return mapAuthError(error)
      }
    },

    async signOut() {
      try {
        const { error } = await client.auth.signOut()
        if (error) return mapAuthError(error)
        return { ok: true, data: undefined }
      } catch (error) {
        return mapAuthError(error)
      }
    },

    async requestPasswordReset(email, redirectTo) {
      const emailCheck = validateEmail(email)
      if (!emailCheck.valid) return { ok: false, message: emailCheck.message }
      try {
        const { error } = await client.auth.resetPasswordForEmail(emailCheck.email, { redirectTo })
        if (error) return mapAuthError(error)
        return { ok: true, data: undefined }
      } catch (error) {
        return mapAuthError(error)
      }
    },

    async updatePassword(newPassword) {
      const passwordCheck = validatePassword(newPassword, { isSignUpOrReset: true })
      if (!passwordCheck.valid) return { ok: false, message: passwordCheck.message }
      try {
        const { error } = await client.auth.updateUser({ password: newPassword })
        if (error) return mapAuthError(error)
        return { ok: true, data: undefined }
      } catch (error) {
        return mapAuthError(error)
      }
    },

    onAuthStateChange(listener) {
      const { data } = client.auth.onAuthStateChange((event, session) => {
        listener({
          user: toUser(session?.user),
          event,
        })
      })
      return () => {
        data.subscription.unsubscribe()
      }
    },
  }
}
