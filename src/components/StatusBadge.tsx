import type { Classification } from '../engine/types.ts'

const STATUS_LABEL: Record<Classification, string> = {
  confirmed: 'Confirmed',
  unclear: 'Unclear',
  missing: 'Missing',
}

const STATUS_DOT: Record<Classification, string> = {
  confirmed: 'bg-[#4E8A6E]',
  unclear: 'bg-[#D49A4A]',
  missing: 'bg-[#C26458]',
}

const STATUS_TEXT: Record<Classification, string> = {
  confirmed: 'text-[#4E8A6E]',
  unclear: 'text-[#D49A4A]',
  missing: 'text-[#C26458]',
}

interface StatusBadgeProps {
  status: Classification
}

export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span className="inline-flex min-h-6 items-center gap-1.5 rounded-[4px] border border-[#222225] bg-[#141417] px-2 text-[11px] font-medium">
      <span aria-hidden="true" className={`size-1.5 rounded-full ${STATUS_DOT[status]}`} />
      <span className={STATUS_TEXT[status]}>{STATUS_LABEL[status]}</span>
    </span>
  )
}
