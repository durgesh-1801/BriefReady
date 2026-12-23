interface PlaceholderPanelProps {
  heading: string
  description: string
  label: string
}

export function PlaceholderPanel({ heading, description, label }: PlaceholderPanelProps) {
  return (
    <section className="rounded-[6px] border border-[#222225] bg-[#141417] px-5 py-6 sm:px-6 sm:py-7">
      <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">{label}</p>
      <h2 className="mt-2.5 text-[16px] font-semibold tracking-[-0.02em] text-[#ECECEF]">{heading}</h2>
      <p className="mt-1.5 max-w-2xl text-[13px] leading-6 text-[#8A8A91]">{description}</p>
    </section>
  )
}
