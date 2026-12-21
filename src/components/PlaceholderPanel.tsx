interface PlaceholderPanelProps {
  heading: string
  description: string
  label: string
}

export function PlaceholderPanel({ heading, description, label }: PlaceholderPanelProps) {
  return (
    <section className="rounded-md border border-line bg-paper px-5 py-6 sm:px-7 sm:py-8">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">{label}</p>
      <h2 className="mt-3 text-lg font-semibold tracking-[-0.02em] text-ink">{heading}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-soft">{description}</p>
    </section>
  )
}
