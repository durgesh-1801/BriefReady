import type { TextareaHTMLAttributes } from 'react'

interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  id: string
  label: string
  hint?: string
}

export function TextAreaField({ id, label, hint, className = '', ...props }: TextAreaFieldProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
        {hint && <span className="text-xs text-ink-muted">{hint}</span>}
      </div>
      <textarea
        id={id}
        className={`block min-h-52 w-full resize-y rounded-md border border-line-strong bg-paper px-4 py-3 text-sm leading-6 text-ink placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-navy focus:outline-none ${className}`}
        {...props}
      />
    </div>
  )
}
