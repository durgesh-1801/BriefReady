export interface TabItem<T extends string> {
  id: T
  label: string
  disabled?: boolean
}

interface TabsProps<T extends string> {
  label: string
  items: readonly TabItem<T>[]
  value: T
  onChange: (value: T) => void
  className?: string
}

export function Tabs<T extends string>({ label, items, value, onChange, className = '' }: TabsProps<T>) {
  return (
    <div role="tablist" aria-label={label} className={`flex items-center gap-4 border-b border-[#222225] ${className}`}>
      {items.map((item) => (
        <button
          key={item.id}
          id={`${label.toLowerCase().replace(/\s+/gu, '-')}-${item.id}`}
          type="button"
          role="tab"
          aria-selected={value === item.id}
          aria-disabled={item.disabled || undefined}
          tabIndex={value === item.id ? 0 : -1}
          disabled={item.disabled}
          onClick={() => onChange(item.id)}
          className={`-mb-px min-h-9 border-b-2 px-1 text-[13px] font-medium transition-[border-color,opacity] duration-150 ${
            value === item.id
              ? 'border-[#ECECEF] text-[#ECECEF]'
              : 'border-transparent text-[#8A8A91] hover:text-[#ECECEF]'
          } disabled:cursor-not-allowed disabled:opacity-50`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
