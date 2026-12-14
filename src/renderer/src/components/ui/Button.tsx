import { forwardRef, type ButtonHTMLAttributes } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover border border-transparent',
  secondary: 'border border-border-strong bg-surface text-fg hover:bg-hover',
  ghost: 'border border-transparent text-fg hover:bg-hover',
  danger: 'border border-transparent bg-danger text-surface hover:opacity-90'
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-7 px-2.5 text-ui-sm',
  md: 'min-h-9 px-3.5'
}

/** Text button. Labels wrap instead of being clipped (long translations). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', className = '', type = 'button', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md py-1 text-center font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...props}
    />
  )
})
