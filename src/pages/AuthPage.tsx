import { useState, type FormEvent } from 'react'
import { Button } from '../components/Button.tsx'
import { PlaceholderPanel } from '../components/PlaceholderPanel.tsx'
import { validateEmail, validatePassword, type AuthOutcome, type AuthUser } from '../utils/authService.ts'
import type { SupabaseEnvState } from '../utils/supabaseEnv.ts'

export type AuthMode = 'sign-in' | 'sign-up' | 'reset-password'

interface AuthPageProps {
  mode: AuthMode
  configured: boolean
  envState?: SupabaseEnvState
  isRecoveryMode: boolean
  isAuthenticated: boolean
  currentEmail?: string | null
  onSwitchMode: (mode: AuthMode) => void
  onSignIn: (email: string, password: string) => Promise<AuthOutcome<AuthUser>>
  onSignUp: (email: string, password: string) => Promise<AuthOutcome<{ user: AuthUser | null; needsEmailConfirmation: boolean }>>
  onRequestReset: (email: string) => Promise<AuthOutcome>
  onUpdatePassword: (newPassword: string) => Promise<AuthOutcome>
  onAuthenticated: () => void
  onContinueAsGuest: () => void
}

export function AuthPage({
  mode,
  configured,
  envState,
  isRecoveryMode,
  isAuthenticated,
  currentEmail,
  onSwitchMode,
  onSignIn,
  onSignUp,
  onRequestReset,
  onUpdatePassword,
  onAuthenticated,
  onContinueAsGuest,
}: AuthPageProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  if (!configured) {
    const isInvalidConfig = envState?.status === 'error'
    return (
      <div className="mx-auto max-w-md space-y-6 py-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">Account access</h1>
          <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
            {isInvalidConfig
              ? 'Supabase environment configuration has errors.'
              : 'Cloud authentication requires Supabase environment variables.'}
          </p>
        </div>
        <PlaceholderPanel
          label={isInvalidConfig ? 'Configuration error' : 'Local guest mode'}
          heading={isInvalidConfig
            ? 'Supabase configuration is invalid'
            : 'Supabase is not configured in this environment'}
          description={isInvalidConfig
            ? envState.message
            : 'Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (or legacy VITE_SUPABASE_ANON_KEY) in .env.local (or Vercel project settings) to enable email/password sign-in and cloud project persistence. You can continue using local guest workspaces now.'}
        />
        {isInvalidConfig && envState.issues.length > 0 && (
          <ul role="alert" className="list-disc space-y-1 rounded-[6px] border border-[#C26458]/45 bg-[#141417] py-3 pl-8 pr-4 text-[12px] text-[#D48379]">
            {envState.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        <Button type="button" variant="primary" onClick={onContinueAsGuest}>
          Continue as Guest
        </Button>
      </div>
    )
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    setStatusMessage(null)

    if (mode === 'reset-password' && isRecoveryMode) {
      const pwCheck = validatePassword(password, { isSignUpOrReset: true })
      if (!pwCheck.valid) {
        setFormError(pwCheck.message)
        return
      }
      if (password !== confirmPassword) {
        setFormError('Passwords do not match.')
        return
      }
      setSubmitting(true)
      const outcome = await onUpdatePassword(password)
      setSubmitting(false)
      if (!outcome.ok) {
        setFormError(outcome.message)
        return
      }
      setPassword('')
      setConfirmPassword('')
      setStatusMessage('Password updated successfully. You can open your cloud projects now.')
      return
    }

    const emailCheck = validateEmail(email)
    if (!emailCheck.valid) {
      setFormError(emailCheck.message)
      return
    }

    if (mode === 'reset-password') {
      setSubmitting(true)
      const outcome = await onRequestReset(emailCheck.email)
      setSubmitting(false)
      if (!outcome.ok) {
        setFormError(outcome.message)
        return
      }
      setStatusMessage('If an account exists for that email, a password reset link has been sent.')
      return
    }

    const pwCheck = validatePassword(password, { isSignUpOrReset: mode === 'sign-up' })
    if (!pwCheck.valid) {
      setFormError(pwCheck.message)
      return
    }

    if (mode === 'sign-up' && password !== confirmPassword) {
      setFormError('Passwords do not match.')
      return
    }

    setSubmitting(true)
    if (mode === 'sign-in') {
      const outcome = await onSignIn(emailCheck.email, password)
      setSubmitting(false)
      if (!outcome.ok) {
        setFormError(outcome.message)
        return
      }
      setPassword('')
      onAuthenticated()
      return
    }

    const outcome = await onSignUp(emailCheck.email, password)
    setSubmitting(false)
    if (!outcome.ok) {
      setFormError(outcome.message)
      return
    }
    setPassword('')
    setConfirmPassword('')
    if (outcome.data.needsEmailConfirmation) {
      setStatusMessage('Account created. Check your email inbox to confirm your address before signing in.')
    } else {
      onAuthenticated()
    }
  }

  const heading = mode === 'sign-in'
    ? 'Sign in'
    : mode === 'sign-up'
      ? 'Create account'
      : isRecoveryMode
        ? 'Set a new password'
        : 'Reset password'

  const subtitle = mode === 'sign-in'
    ? 'Sign in to access your private cloud project workspaces.'
    : mode === 'sign-up'
      ? 'Create an account with Supabase Auth (email & password). Local guest projects are never uploaded automatically.'
      : isRecoveryMode
        ? 'Enter a new password for your account.'
        : 'Enter your email address to receive a password reset link.'

  return (
    <div className="mx-auto max-w-md space-y-6 py-4">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">{heading}</h1>
        <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">{subtitle}</p>
      </div>

      {isAuthenticated && !(mode === 'reset-password' && isRecoveryMode) && (
        <div className="rounded-[6px] border border-[#4E8A6E]/45 bg-[#141417] px-4 py-3 text-[13px] text-[#ECECEF]">
          <p>Signed in as <span className="font-mono text-[#4E8A6E]">{currentEmail}</span>.</p>
          <div className="mt-3">
            <Button type="button" variant="primary" onClick={onAuthenticated}>
              Open cloud projects
            </Button>
          </div>
        </div>
      )}

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4 rounded-[6px] border border-[#222225] bg-[#141417] p-5">
        {!(mode === 'reset-password' && isRecoveryMode) && (
          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-[13px] font-medium text-[#ECECEF]">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              disabled={submitting}
              onChange={(event) => {
                setEmail(event.currentTarget.value)
                if (formError) setFormError(null)
              }}
              placeholder="you@studio.com"
              className="block min-h-9 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none"
            />
          </div>
        )}

        {(mode !== 'reset-password' || isRecoveryMode) && (
          <div className="space-y-1.5">
            <label htmlFor="auth-password" className="block text-[13px] font-medium text-[#ECECEF]">
              {isRecoveryMode ? 'New password' : 'Password'}
            </label>
            <input
              id="auth-password"
              type="password"
              autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
              value={password}
              disabled={submitting}
              onChange={(event) => {
                setPassword(event.currentTarget.value)
                if (formError) setFormError(null)
              }}
              placeholder={mode === 'sign-in' ? 'Enter password' : 'At least 8 characters'}
              className="block min-h-9 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none"
            />
          </div>
        )}

        {(mode === 'sign-up' || (mode === 'reset-password' && isRecoveryMode)) && (
          <div className="space-y-1.5">
            <label htmlFor="auth-password-confirm" className="block text-[13px] font-medium text-[#ECECEF]">
              Confirm password
            </label>
            <input
              id="auth-password-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              disabled={submitting}
              onChange={(event) => {
                setConfirmPassword(event.currentTarget.value)
                if (formError) setFormError(null)
              }}
              placeholder="Re-enter password"
              className="block min-h-9 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] placeholder:text-[#8A8A91] focus:border-[#ECECEF] focus:outline-none"
            />
          </div>
        )}

        {formError && (
          <p role="alert" className="rounded-[6px] border border-[#C26458]/45 bg-[#0E0E10] px-3 py-2 text-[12px] font-medium text-[#D48379]">
            {formError}
          </p>
        )}

        {statusMessage && (
          <p role="status" className="rounded-[6px] border border-[#4E8A6E]/45 bg-[#0E0E10] px-3 py-2 text-[12px] font-medium text-[#4E8A6E]">
            {statusMessage}
          </p>
        )}

        <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
          {submitting
            ? 'Please wait...'
            : mode === 'sign-in'
              ? 'Sign in'
              : mode === 'sign-up'
                ? 'Create account'
                : isRecoveryMode
                  ? 'Update password'
                  : 'Send reset link'}
        </Button>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222225] pt-3 text-[12px] text-[#8A8A91]">
          {mode !== 'sign-in' && (
            <button type="button" className="inline-flex min-h-8 items-center hover:text-[#ECECEF]" onClick={() => { setFormError(null); setStatusMessage(null); onSwitchMode('sign-in') }}>
              Sign in instead
            </button>
          )}
          {mode !== 'sign-up' && (
            <button type="button" className="inline-flex min-h-8 items-center hover:text-[#ECECEF]" onClick={() => { setFormError(null); setStatusMessage(null); onSwitchMode('sign-up') }}>
              Create account
            </button>
          )}
          {mode === 'sign-in' && (
            <button type="button" className="inline-flex min-h-8 items-center hover:text-[#ECECEF]" onClick={() => { setFormError(null); setStatusMessage(null); onSwitchMode('reset-password') }}>
              Forgot password?
            </button>
          )}
        </div>
      </form>

      {!isAuthenticated && (
        <div className="space-y-2">
          <Button type="button" variant="secondary" className="w-full" onClick={onContinueAsGuest}>
            Continue as Guest
          </Button>
          <p className="text-center text-[11px] leading-4 text-[#8A8A91]">
            Use BriefReady immediately with local browser storage. Guest projects are saved in this browser and never uploaded automatically.
          </p>
        </div>
      )}
    </div>
  )
}
