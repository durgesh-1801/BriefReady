import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AuthStatus } from '../hooks/useAuth.ts'
import type { SaveStatus } from '../hooks/useProjectWorkspace.ts'
import { formatReadableTimestamp } from '../utils/formatTimestamp.ts'
import type { WorkspacePage } from '../utils/router.ts'
import type { SupabaseEnvState } from '../utils/supabaseEnv.ts'

export type { WorkspacePage }

interface AppShellProps {
  activePage: WorkspacePage | null
  activeSectionLabel?: string
  activeProjectName?: string | null
  hasResult?: boolean
  saveStatus?: SaveStatus
  supabaseEnvState?: SupabaseEnvState
  authStatus?: AuthStatus
  userEmail?: string | null
  onNavigate: (page: WorkspacePage) => void
  onOpenProjects?: () => void
  onOpenSignIn?: () => void
  onSignOut?: () => void
  isProjectsActive?: boolean
  children: ReactNode
}

const NAV_ITEMS: readonly { id: WorkspacePage; label: string; mobileLabel: string; number: string }[] = [
  { id: 'new-analysis', label: 'New analysis', mobileLabel: 'New', number: '01' },
  { id: 'review', label: 'Analysis review', mobileLabel: 'Review', number: '02' },
  { id: 'brief', label: 'Generated brief', mobileLabel: 'Brief', number: '03' },
]

function Brand() {
  return (
    <div className="flex items-center gap-2.5" aria-label="BriefReady">
      <span className="grid size-7 place-items-center rounded-[6px] border border-[#323236] bg-[#18181B] font-mono text-[11px] font-medium tracking-tight text-[#ECECEF]">
        BR
      </span>
      <span className="text-[14px] font-semibold tracking-[-0.02em] text-[#ECECEF]">BriefReady</span>
    </div>
  )
}

function Navigation({
  activePage,
  hasResult = false,
  onNavigate,
  mobile = false,
}: Pick<AppShellProps, 'activePage' | 'hasResult' | 'onNavigate'> & { mobile?: boolean }) {
  const activeIndex = activePage ? NAV_ITEMS.findIndex((item) => item.id === activePage) : -1

  return (
    <nav aria-label="Workspace navigation" className={mobile ? 'flex gap-1 px-3 pb-2' : 'space-y-0.5'}>
      {NAV_ITEMS.map((item, index) => {
        const active = item.id === activePage
        const completed = hasResult && activeIndex >= 0 && index < activeIndex
        return (
          <button
            key={item.id}
            type="button"
            aria-label={mobile ? item.label : undefined}
            aria-current={active ? 'page' : undefined}
            onClick={() => onNavigate(item.id)}
            className={mobile
              ? `flex min-h-9 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-[6px] px-2 text-[12px] font-medium transition-[border-color,opacity,background-color] duration-150 ${
                  active
                    ? 'border border-[#222225] bg-[#18181B] text-[#ECECEF]'
                    : 'border border-transparent text-[#8A8A91] hover:text-[#ECECEF]'
                }`
              : `flex min-h-9 w-full items-center justify-between rounded-[6px] px-2.5 text-left text-[13px] transition-[border-color,opacity,background-color] duration-150 ${
                  active
                    ? 'border border-[#222225] bg-[#18181B] font-medium text-[#ECECEF]'
                    : 'border border-transparent text-[#8A8A91] hover:bg-[#141417] hover:text-[#ECECEF]'
                }`}
          >
            <span className="flex items-center gap-2.5">
              {!mobile && (
                <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-[#ECECEF]' : 'text-[#8A8A91]'}`}>
                  {item.number}
                </span>
              )}
              <span>{mobile ? item.mobileLabel : item.label}</span>
            </span>
            {!mobile && active && (
              <span aria-hidden="true" className="size-1.5 rounded-full bg-[#D49A4A]" />
            )}
            {!mobile && !active && completed && (
              <span aria-hidden="true" className="font-mono text-[11px] text-[#8A8A91]">✓</span>
            )}
          </button>
        )
      })}
    </nav>
  )
}

function ModeStatusLabel({
  state,
  authStatus,
  userEmail,
  onOpenSignIn,
  onSignOut,
}: {
  state?: SupabaseEnvState
  authStatus?: AuthStatus
  userEmail?: string | null
  onOpenSignIn?: () => void
  onSignOut?: () => void
}) {
  if (!state || state.status === 'guest-mode') {
    return <p className="mt-1 font-mono text-[10px] text-[#8A8A91]">Local guest mode</p>
  }
  if (state.status === 'error') {
    return <p className="mt-1 font-mono text-[10px] text-[#C26458]">Config error · local mode</p>
  }
  if (authStatus === 'loading') {
    return <p className="mt-1 font-mono text-[10px] text-[#8A8A91]">Checking session...</p>
  }
  if (authStatus === 'authenticated' && userEmail) {
    return (
      <div className="mt-1.5 space-y-1.5">
        <p className="truncate font-mono text-[10px] text-[#4E8A6E]" title={userEmail}>
          Cloud · {userEmail}
        </p>
        {onSignOut && (
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex min-h-7 items-center text-[11px] text-[#8A8A91] underline decoration-[#323236] underline-offset-2 hover:text-[#ECECEF]"
          >
            Sign out
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="mt-1.5 space-y-1.5">
      <p className="font-mono text-[10px] text-[#8A8A91]">Local guest mode</p>
      {onOpenSignIn && (
        <button
          type="button"
          onClick={onOpenSignIn}
          className="inline-flex min-h-7 items-center text-[11px] font-medium text-[#ECECEF] underline decoration-[#323236] underline-offset-2 hover:decoration-[#ECECEF]"
        >
          Sign in for cloud sync
        </button>
      )}
    </div>
  )
}

function MobileAccountMenu({
  userEmail,
  onSignOut,
}: {
  userEmail: string
  onSignOut?: () => void
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const signOutButtonRef = useRef<HTMLButtonElement | null>(null)

  const initial = (userEmail.trim()[0] ?? 'U').toUpperCase()

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (open) {
      signOutButtonRef.current?.focus()
    }
  }, [open])

  return (
    <div ref={containerRef} className="relative lg:hidden">
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Account menu for ${userEmail}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="mobile-account-menu"
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-8 items-center gap-1.5 rounded-[6px] border border-[#222225] bg-[#141417] px-2 text-[12px] font-medium text-[#ECECEF] transition-colors hover:border-[#323236] hover:bg-[#18181B]"
      >
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[#4E8A6E]" />
        <span aria-hidden="true" className="font-mono text-[11px]">{initial}</span>
      </button>

      {open && (
        <div
          id="mobile-account-menu"
          role="menu"
          aria-label="Account options"
          className="absolute right-0 top-full z-40 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-[6px] border border-[#222225] bg-[#141417] p-3 shadow-lg"
        >
          <div className="space-y-1 pb-2.5">
            <p className="flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#4E8A6E]">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-[#4E8A6E]" />
              Cloud account
            </p>
            <p className="break-all font-mono text-[11px] leading-4 text-[#ECECEF]">
              {userEmail}
            </p>
          </div>
          {onSignOut && (
            <div className="border-t border-[#222225] pt-2">
              <button
                ref={signOutButtonRef}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onSignOut()
                }}
                className="flex min-h-9 w-full items-center rounded-[6px] px-2.5 text-left text-[13px] font-medium text-[#ECECEF] transition-colors hover:bg-[#18181B]"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function HeaderSaveStatus({ status }: { status?: SaveStatus }) {
  if (!status || status.kind === 'idle') return null
  if (status.kind === 'saving') {
    return (
      <span className="font-mono text-[11px] text-[#8A8A91]" role="status" aria-live="polite">
        Saving...
      </span>
    )
  }
  if (status.kind === 'saved') {
    return (
      <span className="shrink-0 font-mono text-[11px] text-[#4E8A6E]" role="status" aria-live="polite">
        Saved<span className="hidden sm:inline"> · {formatReadableTimestamp(status.updatedAt)}</span>
      </span>
    )
  }
  if (status.kind === 'conflict') {
    return (
      <span className="font-mono text-[11px] font-medium text-[#D49A4A]" role="alert">
        Save conflict
      </span>
    )
  }
  return (
    <span className="font-mono text-[11px] font-medium text-[#D48379]" role="alert">
      Save failed
    </span>
  )
}

export function AppShell({
  activePage,
  activeSectionLabel,
  activeProjectName,
  hasResult = false,
  saveStatus,
  supabaseEnvState,
  authStatus,
  userEmail,
  onNavigate,
  onOpenProjects,
  onOpenSignIn,
  onSignOut,
  isProjectsActive = false,
  children,
}: AppShellProps) {
  const matchedNav = activePage ? NAV_ITEMS.find((item) => item.id === activePage) : undefined
  const currentLabel = activeSectionLabel ?? matchedNav?.label ?? 'Workspace'
  const currentNumber = matchedNav?.number ?? null

  return (
    <div className="print-root min-h-screen bg-[#0E0E10] text-[#ECECEF] lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="workspace-sidebar hidden border-r border-[#222225] bg-[#111113] px-3.5 py-4 lg:flex lg:flex-col">
        <div className="px-1.5 py-1">
          <Brand />
        </div>
        <div className="mb-2 mt-7 px-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
          Workspace
        </div>
        <Navigation activePage={activePage} hasResult={hasResult} onNavigate={onNavigate} />
        {onOpenProjects && (
          <div className="mt-5 border-t border-[#222225] pt-4">
            <button
              type="button"
              aria-current={isProjectsActive ? 'page' : undefined}
              onClick={onOpenProjects}
              className={`flex min-h-9 w-full items-center justify-between rounded-[6px] px-2.5 text-left text-[13px] transition-[border-color,opacity,background-color] duration-150 ${
                isProjectsActive
                  ? 'border border-[#222225] bg-[#18181B] font-medium text-[#ECECEF]'
                  : 'border border-transparent text-[#8A8A91] hover:bg-[#141417] hover:text-[#ECECEF]'
              }`}
            >
              <span>Projects</span>
            </button>
          </div>
        )}
        <div className="mt-auto border-t border-[#222225] px-2 pt-4">
          <ModeStatusLabel
            state={supabaseEnvState}
            authStatus={authStatus}
            userEmail={userEmail}
            onOpenSignIn={onOpenSignIn}
            onSignOut={onSignOut}
          />
          <p className="mt-1 font-mono text-[10px] text-[#8A8A91]">v1.1.0</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col bg-[#0E0E10]">
        <header className="workspace-navigation border-b border-[#222225] bg-[#0E0E10]">
          <div className="flex min-h-[52px] items-center justify-between gap-2 px-3 sm:px-6 lg:px-8">
            <div className="shrink-0 lg:hidden"><Brand /></div>
            <div className="hidden min-w-0 items-center text-[13px] text-[#8A8A91] lg:flex">
              <span>Workspace</span>
              {activeProjectName && (
                <>
                  <span className="mx-2 text-[#323236]">/</span>
                  <span className="max-w-[220px] truncate text-[#B4B4BC]">{activeProjectName}</span>
                </>
              )}
              <span className="mx-2 text-[#323236]">/</span>
              <span className="font-medium text-[#ECECEF]">{currentLabel}</span>
            </div>
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <HeaderSaveStatus status={saveStatus} />
              {onOpenProjects && (
                <button
                  type="button"
                  aria-current={isProjectsActive ? 'page' : undefined}
                  onClick={onOpenProjects}
                  className={`shrink-0 rounded-[6px] px-2 py-1 text-[12px] font-medium transition-colors lg:hidden ${
                    isProjectsActive ? 'bg-[#18181B] text-[#ECECEF]' : 'text-[#8A8A91] hover:text-[#ECECEF]'
                  }`}
                >
                  Projects
                </button>
              )}
              {currentNumber ? (
                <div className="hidden shrink-0 font-mono text-xs tabular-nums text-[#8A8A91] sm:block" aria-label={`Workspace section ${currentNumber} of 03`}>
                  {currentNumber}<span className="mx-1.5 text-[#323236]">/</span>03
                </div>
              ) : (
                <div className={`${isProjectsActive ? 'hidden lg:block' : 'hidden sm:block'} shrink-0 font-mono text-[11px] text-[#8A8A91]`}>
                  {currentLabel}
                </div>
              )}
              {authStatus === 'authenticated' && userEmail && (
                <MobileAccountMenu userEmail={userEmail} onSignOut={onSignOut} />
              )}
            </div>
          </div>
          <div className="border-t border-[#222225] lg:hidden">
            <Navigation activePage={activePage} hasResult={hasResult} onNavigate={onNavigate} mobile />
          </div>
        </header>

        <main className="print-main mx-auto w-full min-w-0 max-w-[1280px] flex-1 px-4 py-6 sm:px-6 sm:py-7 lg:px-8 lg:py-8">
          {supabaseEnvState?.status === 'error' && (
            <div
              role="alert"
              className="print-hide mb-6 rounded-[6px] border border-[#C26458]/45 bg-[#141417] px-4 py-3 text-[13px] leading-5 text-[#ECECEF]"
            >
              <p className="font-medium text-[#D48379]">{supabaseEnvState.message}</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[12px] text-[#B4B4BC]">
                {supabaseEnvState.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  )
}
