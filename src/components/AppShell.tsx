import type { ReactNode } from 'react'

export type WorkspacePage = 'new-analysis' | 'review' | 'brief'

interface AppShellProps {
  activePage: WorkspacePage
  onNavigate: (page: WorkspacePage) => void
  children: ReactNode
}

const NAV_ITEMS: readonly { id: WorkspacePage; label: string; number: string }[] = [
  { id: 'new-analysis', label: 'New analysis', number: '01' },
  { id: 'review', label: 'Analysis review', number: '02' },
  { id: 'brief', label: 'Generated brief', number: '03' },
]

function Brand() {
  return (
    <div className="flex items-center gap-3" aria-label="BriefReady">
      <span className="grid size-9 place-items-center rounded-md bg-navy text-xs font-semibold tracking-tight text-white">BR</span>
      <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink">BriefReady</span>
    </div>
  )
}

function Navigation({ activePage, onNavigate, mobile = false }: Pick<AppShellProps, 'activePage' | 'onNavigate'> & { mobile?: boolean }) {
  return (
    <nav aria-label="Workspace navigation" className={mobile ? 'flex gap-1 overflow-x-auto px-4 pb-2' : 'space-y-1'}>
      {NAV_ITEMS.map((item) => {
        const active = item.id === activePage
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onNavigate(item.id)}
            className={mobile
              ? `flex min-h-10 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors ${active ? 'bg-paper text-ink' : 'text-ink-muted hover:bg-paper/70 hover:text-ink'}`
              : `flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm transition-colors ${active ? 'bg-paper text-ink shadow-[0_1px_1px_rgba(30,35,40,0.04)]' : 'text-ink-soft hover:bg-paper/70 hover:text-ink'}`}
          >
            {!mobile && <span className={`text-[11px] tabular-nums ${active ? 'text-navy' : 'text-ink-muted'}`}>{item.number}</span>}
            <span>{item.label}</span>
          </button>
        )
      })}
    </nav>
  )
}

export function AppShell({ activePage, onNavigate, children }: AppShellProps) {
  const currentLabel = NAV_ITEMS.find((item) => item.id === activePage)?.label ?? 'Workspace'
  const currentNumber = NAV_ITEMS.find((item) => item.id === activePage)?.number ?? '01'

  return (
    <div className="print-root min-h-screen bg-canvas text-ink lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="workspace-sidebar hidden border-r border-line bg-canvas px-5 py-7 lg:flex lg:flex-col">
        <Brand />
        <div className="mb-3 mt-12 px-3 text-[10px] font-semibold uppercase tracking-[0.17em] text-ink-muted">Workspace</div>
        <Navigation activePage={activePage} onNavigate={onNavigate} />
        <div className="mt-auto border-t border-line pt-5">
          <p className="text-xs font-medium text-ink-soft">BriefReady</p>
          <p className="mt-1 text-xs text-ink-muted">Project intake and review</p>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="workspace-navigation border-b border-line bg-canvas/95">
          <div className="flex min-h-[68px] items-center justify-between px-4 sm:px-7 lg:px-10">
            <div className="lg:hidden"><Brand /></div>
            <div className="hidden text-sm text-ink-muted lg:block">
              <span>Workspace</span><span className="mx-2 text-line-strong">/</span><span className="text-ink-soft">{currentLabel}</span>
            </div>
            <div className="text-xs tabular-nums text-ink-muted" aria-label={`Workspace section ${currentNumber} of 03`}>
              {currentNumber}<span className="mx-1.5 text-line-strong">/</span>03
            </div>
          </div>
          <div className="border-t border-line/70 lg:hidden">
            <Navigation activePage={activePage} onNavigate={onNavigate} mobile />
          </div>
        </header>

        <main className="print-main mx-auto w-full max-w-[1160px] px-4 py-8 sm:px-7 sm:py-10 lg:px-10 lg:py-12">
          {children}
        </main>
      </div>
    </div>
  )
}
