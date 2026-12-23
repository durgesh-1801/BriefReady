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
        <label htmlFor={id} className="text-[13px] font-medium text-[#ECECEF]">{label}</label>
        {hint && <span className="font-mono text-[11px] text-[#8A8A91]">{hint}</span>}
      </div>
      <input
        id={id}
        className={`block min-h-9 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] placeholder:text-[#8A8A91]/60 transition-[border-color] duration-150 hover:border-[#323236] focus:border-[#ECECEF] focus:outline-none ${className}`}
        {...props}
      />
    </div>
  )
}
