import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cx } from './cx'

/**
 * - primary: the main action of a view or dialog (one per area);
 * - secondary: other actions, and buttons next to a field (Browse…, Clear);
 * - ghost: toolbar actions in normal text;
 * - subtle: Cancel / Discard: muted text, no border;
 * - danger: confirms a destructive action (solid red);
 * - danger-outline: stops or cancels something running (Stop query);
 * - danger-ghost: starts a destructive flow that asks for confirmation (Delete…);
 * - on-color: on a coloured bar (warning bar), follows the bar's text colour;
 * - link: inline text action (Count, Back to the first page).
 * Never override the colours with `className`: add a variant instead.
 */
export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'subtle'
  | 'danger'
  | 'danger-outline'
  | 'danger-ghost'
  | 'on-color'
  | 'link'
export type ButtonSize = 'sm' | 'md'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'border-transparent bg-accent text-accent-fg enabled:hover:bg-accent-hover',
  secondary: 'border-border-strong bg-surface text-fg enabled:hover:bg-hover',
  ghost: 'border-transparent text-fg enabled:hover:bg-hover',
  subtle: 'border-transparent text-fg-muted enabled:hover:bg-hover enabled:hover:text-fg',
  danger:
    'border-transparent bg-danger-solid text-danger-solid-fg enabled:hover:bg-danger-solid/90',
  'danger-outline': 'border-danger/60 bg-surface text-danger enabled:hover:bg-danger/10',
  'danger-ghost': 'border-transparent text-danger enabled:hover:bg-danger/10',
  'on-color':
    'border-current text-current enabled:hover:bg-current/15 focus-visible:outline-current',
  link: 'border-transparent px-1.5! text-accent-text enabled:hover:underline'
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-control-sm px-2.5 text-ui-sm',
  md: 'min-h-control px-3'
}

/** Text button. Labels wrap instead of being clipped (long translations). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', className, type = 'button', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control border py-0.5 text-center font-medium transition-colors disabled:opacity-40',
        VARIANTS[variant],
        SIZES[size],
        className
      )}
      {...props}
    />
  )
})
