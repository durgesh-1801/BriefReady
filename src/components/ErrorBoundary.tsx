import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from './Button.tsx'

export interface ErrorBoundaryFallbackProps {
  onReload: () => void
  onReturnHome?: () => void
}

/**
 * Dark-theme recovery screen rendered when an unexpected runtime error occurs.
 * Intentionally avoids displaying raw stack traces, tokens, or diagnostic internals.
 */
export function ErrorBoundaryFallback({ onReload, onReturnHome }: ErrorBoundaryFallbackProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0E0E10] px-4 py-10 text-[#ECECEF]">
      <div
        role="alert"
        className="w-full max-w-md space-y-5 rounded-[6px] border border-[#222225] bg-[#141417] p-6"
      >
        <div className="space-y-1.5">
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#D48379]">
            Unexpected error
          </p>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#ECECEF]">
            Something went wrong
          </h1>
          <p className="text-[13px] leading-5 text-[#8A8A91]">
            BriefReady ran into an unexpected interface error. Your saved local and cloud projects
            are unaffected—reload the page to restore your workspace safely.
          </p>
        </div>

        <div className="rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3.5 py-2.5 text-[12px] leading-5 text-[#B4B4BC]">
          If this keeps happening after reloading, try opening BriefReady in a fresh tab or
          signing in again.
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="primary" onClick={onReload}>
            Reload BriefReady
          </Button>
          {onReturnHome && (
            <Button type="button" variant="secondary" onClick={onReturnHome}>
              Return to home
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the original error visible during development without leaking internals in production UI.
    if (import.meta.env.DEV) {
      console.error('BriefReady ErrorBoundary caught an error:', error, info)
    }
  }

  private handleReload = () => {
    window.location.reload()
  }

  private handleReturnHome = () => {
    window.location.assign('/')
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <ErrorBoundaryFallback
          onReload={this.handleReload}
          onReturnHome={this.handleReturnHome}
        />
      )
    }
    return this.props.children
  }
}
