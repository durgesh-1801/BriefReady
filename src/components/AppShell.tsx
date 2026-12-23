import type { ReactNode } from 'react'

export type WorkspacePage = 'new-analysis' | 'review' | 'brief'

interface AppShellProps {
  activePage: WorkspacePage
  hasResult?: boolean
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
    <div className="flex items-center gap-2.5" aria-label="BriefReady">
      <span className="grid size-7 place-items-center rounded-[6px] border border-[#323236] bg-[#18181B] font-mono text-[11px] font-medium tracking-tight text-[#ECECEF]">
        BR
      </span>
      <span className="text-[14px] font-semibold tracking-[-0.02em] text-[#ECECEF]">BriefReady</span>
    </div>
  )
}

function Navigation({ activePage, hasResult = false, onNavigate, mobile = false }: Pick<AppShellProps, 'activePage' | 'hasResult' | 'onNavigate'> & { mobile?: boolean }) {
  const activeIndex = NAV_ITEMS.findIndex((item) => item.id === activePage)

  return (
    <nav aria-label="Workspace navigation" className={mobile ? 'scrollbar-subtle flex gap-1 overflow-x-auto px-3 pb-2' : 'space-y-0.5'}>
      {NAV_ITEMS.map((item, index) => {
        const active = item.id === activePage
        const completed = hasResult && index < activeIndex
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onNavigate(item.id)}
            className={mobile
              ? `flex min-h-9 flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[12px] font-medium transition-[border-color,opacity,background-color] duration-150 ${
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
              <span>{item.label}</span>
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

export function AppShell({ activePage, hasResult = false, onNavigate, children }: AppShellProps) {
  const currentLabel = NAV_ITEMS.find((item) => item.id === activePage)?.label ?? 'Workspace'
  const currentNumber = NAV_ITEMS.find((item) => item.id === activePage)?.number ?? '01'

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
        <div className="mt-auto border-t border-[#222225] px-2 pt-4">
          <p className="text-[11px] text-[#8A8A91]">Khushi · Durgesh · Kaustav</p>
          <p className="mt-1 font-mono text-[10px] text-[#8A8A91]/70">v1.1.0</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col bg-[#0E0E10]">
        <header className="workspace-navigation border-b border-[#222225] bg-[#0E0E10]">
          <div className="flex min-h-[52px] items-center justify-between px-4 sm:px-6 lg:px-8">
            <div className="lg:hidden"><Brand /></div>
            <div className="hidden text-[13px] text-[#8A8A91] lg:flex lg:items-center">
              <span>Workspace</span>
              <span className="mx-2 text-[#323236]">/</span>
              <span className="font-medium text-[#ECECEF]">{currentLabel}</span>
            </div>
            <div className="font-mono text-xs tabular-nums text-[#8A8A91]" aria-label={`Workspace section ${currentNumber} of 03`}>
              {currentNumber}<span className="mx-1.5 text-[#323236]">/</span>03
            </div>
          </div>
          <div className="border-t border-[#222225] lg:hidden">
            <Navigation activePage={activePage} hasResult={hasResult} onNavigate={onNavigate} mobile />
          </div>
        </header>

        <main className="print-main mx-auto w-full min-w-0 max-w-[1280px] flex-1 px-4 py-6 sm:px-6 sm:py-7 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  )
}
