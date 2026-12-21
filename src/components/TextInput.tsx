import type { InputHTMLAttributes } from 'react'

interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string
  label: string
  hint?: string
}

export function TextInput({ id, label, hint, className = '', ...props }: TextInputProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
        {hint && <span className="text-xs text-ink-muted">{hint}</span>}
      </div>
      <input
        id={id}
        className={`block min-h-10 w-full rounded-md border border-line-strong bg-paper px-3.5 text-sm text-ink placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-navy focus:outline-none ${className}`}
        {...props}
      />
    </div>
  )
}
