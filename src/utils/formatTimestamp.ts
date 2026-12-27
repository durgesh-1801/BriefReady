/** Formats an ISO timestamp for readable UI and Markdown display, falling back safely if invalid. */
export function formatReadableTimestamp(iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return iso
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(parsed))
}
