import type { Classification } from '../engine/types.ts'

const STATUS_LABEL: Record<Classification, string> = {
  confirmed: 'Confirmed',
  unclear: 'Unclear',
  missing: 'Missing',
}

const STATUS_CLASSES: Record<Classification, string> = {
  confirmed: 'border-confirmed/20 bg-confirmed-wash text-confirmed',
  unclear: 'border-unclear/20 bg-unclear-wash text-unclear',
  missing: 'border-missing/20 bg-missing-wash text-missing',
}

interface StatusBadgeProps {
  status: Classification
}

export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span className={`inline-flex min-h-6 items-center rounded-full border px-2.5 text-xs font-medium ${STATUS_CLASSES[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  )
}
