import type { ReactNode } from 'react'
import { DropdownMenu } from 'radix-ui'
import { cx } from './cx'
import { ChevronDownIcon } from './icons'
import { MENU_CONTENT } from './menu'

export interface SplitButtonProps {
  /** Content of the main button (icon, label, Kbd). */
  children: ReactNode
  onClick: () => void
  /** Disables both halves: the whole control fades. */
  disabled?: boolean
  title?: string
  /** Accessible name and tooltip of the menu half (already translated). */
  menuLabel: string
  /** DropdownMenu.Item elements (use MENU_ITEM). */
  menu: ReactNode
}

const HALF =
  'inline-flex min-h-control items-center gap-1.5 bg-accent font-medium text-accent-fg transition-colors enabled:hover:bg-accent-hover'

/** Primary button with a menu of related actions on its right half (Run ▾). */
export function SplitButton({
  children,
  onClick,
  disabled = false,
  title,
  menuLabel,
  menu
}: SplitButtonProps): React.JSX.Element {
  return (
    <div className={cx('inline-flex shrink-0 items-stretch', disabled && 'opacity-40')}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        title={title}
        className={cx(HALF, 'rounded-l-control py-0.5 pr-2.5 pl-3')}
      >
        {children}
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={menuLabel}
            title={menuLabel}
            className={cx(HALF, 'rounded-r-control border-l border-accent-fg/25 px-2')}
          >
            <ChevronDownIcon className="size-3.5" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={4} className={MENU_CONTENT}>
            {menu}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  )
}
