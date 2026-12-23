import type { ReactNode } from 'react'

interface SectionHeaderProps {
  eyebrow?: string
  title: string
  description?: string
  action?: ReactNode
}

export function SectionHeader({ eyebrow, title, description, action }: SectionHeaderProps) {
  return (
    <header className="flex flex-col gap-4 border-b border-[#222225] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        {eyebrow && (
          <p className="mb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
            {eyebrow}
          </p>
        )}
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">{title}</h1>
        {description && <p className="mt-1 max-w-xl text-[13px] leading-5 text-[#8A8A91]">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  )
}
