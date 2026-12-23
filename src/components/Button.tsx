import type { ButtonHTMLAttributes } from 'react'

type ButtonVariant = 'primary' | 'secondary' | 'quiet'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-[#ECECEF] text-[#0E0E10] hover:bg-[#DCDCE0] disabled:border disabled:border-[#222225] disabled:bg-[#1A1A1E] disabled:text-[#8A8A91]',
  secondary: 'border border-[#222225] bg-[#141417] text-[#ECECEF] hover:border-[#323236] hover:bg-[#1A1A1E] disabled:border-[#222225] disabled:bg-[#111113] disabled:text-[#8A8A91]',
  quiet: 'bg-transparent text-[#8A8A91] hover:bg-[#141417] hover:text-[#ECECEF] disabled:text-[#8A8A91]',
}

export function Button({ variant = 'primary', className = '', ...props }: ButtonProps) {
  return (
    <button
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-[6px] px-3.5 py-1.5 text-[13px] font-medium transition-[border-color,opacity,background-color] duration-150 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    />
  )
}
