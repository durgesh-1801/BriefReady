import { StatusBadge } from './StatusBadge.tsx'

export function StatusLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-label="Requirement status key">
      <StatusBadge status="confirmed" />
      <StatusBadge status="unclear" />
      <StatusBadge status="missing" />
    </div>
  )
}
