import type { ReactNode } from 'react'
import { Dialog as RadixDialog } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { IconButton } from './IconButton'

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl'

export interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Already translated. */
  title: string
  /** Already translated; shown next to the title in a muted colour. */
  description?: string
  children: ReactNode
  /** Buttons row at the bottom. */
  footer?: ReactNode
  size?: DialogSize
}

const SIZES: Record<DialogSize, string> = {
  sm: 'w-[min(26rem,calc(100vw-2rem))]',
  md: 'w-[min(36rem,calc(100vw-2rem))]',
  lg: 'w-[min(60rem,calc(100vw-2rem))]',
  xl: 'w-[min(72rem,calc(100vw-2rem))]'
}

/** Modal dialog with a title, a scrollable body and an optional footer. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md'
}: DialogProps): React.JSX.Element {
  const { t } = useTranslation('ui')
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <RadixDialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={`fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-border bg-surface text-fg shadow-2xl focus:outline-none ${SIZES[size]}`}
        >
          <div className="flex items-start gap-3 border-b border-border px-5 py-4">
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
              <RadixDialog.Title className="text-base font-semibold break-words">
                {title}
              </RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="break-words text-fg-muted">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close asChild>
              <IconButton label={t('dialog.close')}>
                <CloseIcon />
              </IconButton>
            </RadixDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
          {footer && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
              {footer}
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}

function CloseIcon(): React.JSX.Element {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}
