import type { FormEvent, ReactNode } from 'react'
import { Dialog as RadixDialog } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { cx } from './cx'
import { IconButton } from './IconButton'
import { CloseIcon } from './icons'

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | 'full' | 'workspace'

export interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Already translated. */
  title: string
  /** Already translated; shown next to the title in a muted colour. */
  description?: string
  /** Accessible name of the close button, when "Close" is not specific enough. */
  closeLabel?: string
  /** Buttons in the header, before the close button (connection manager). */
  headerActions?: ReactNode
  /**
   * The body. Wrapped in a padded, scrolling DialogBody unless `layout="custom"`, where the
   * children build the area under the header themselves from DialogBody, DialogTabList,
   * DialogFooter and DialogForm.
   */
  children: ReactNode
  /** Buttons row at the bottom (ignored with `layout="custom"`). */
  footer?: ReactNode
  /** Renders the body and the footer inside a form (Enter submits). */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  size?: DialogSize
  layout?: 'default' | 'custom'
  /** Escape pressed: call `event.preventDefault()` to keep the dialog open (inline edits). */
  onEscapeKeyDown?: (event: KeyboardEvent) => void
}

const SIZES: Record<DialogSize, string> = {
  sm: 'w-[min(26rem,calc(100vw-2rem))]',
  md: 'w-[min(36rem,calc(100vw-2rem))]',
  lg: 'w-[min(60rem,calc(100vw-2rem))]',
  xl: 'w-[min(72rem,calc(100vw-2rem))]',
  full: 'h-[min(50rem,calc(100vh-2rem))] w-[min(72rem,calc(100vw-2rem))]',
  /** Editors with the room of a tab (bulk changes): the window minus 16 px on each side. */
  workspace: 'h-[calc(100vh-2rem)] w-[min(96rem,calc(100vw-2rem))]'
}

/**
 * Modal dialog: header (title, description, actions, close), body, footer. Every dialog of
 * the app uses it, so padding, borders, title size and the close button are the same.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  headerActions,
  children,
  footer,
  onSubmit,
  size = 'md',
  layout = 'default',
  onEscapeKeyDown
}: DialogProps): React.JSX.Element {
  const { t } = useTranslation('ui')
  const content =
    layout === 'custom' ? (
      children
    ) : (
      <>
        <DialogBody>{children}</DialogBody>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </>
    )
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay data-mg-overlay="" className="fixed inset-0 z-40 bg-overlay" />
        <RadixDialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          // A field that ends its editing unmounts and drops the focus: that must never close
          // the dialog (closing is Escape, the close button or a click outside).
          onFocusOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={onEscapeKeyDown}
          className={cx(
            'fixed top-[calc(50%+var(--mg-safe-top)/2)] left-1/2 z-50 flex max-h-[calc(100vh-2rem-var(--mg-safe-top))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-panel border border-border bg-surface text-fg shadow-2xl focus:outline-none',
            SIZES[size]
          )}
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-border py-3 pr-3 pl-5">
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
              <RadixDialog.Title className="text-title font-semibold break-words">
                {title}
              </RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="break-words text-fg-muted">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            {headerActions && (
              <div className="flex flex-wrap items-center gap-2">{headerActions}</div>
            )}
            <RadixDialog.Close asChild>
              <IconButton label={closeLabel ?? t('dialog.close')}>
                <CloseIcon />
              </IconButton>
            </RadixDialog.Close>
          </div>
          {onSubmit ? <DialogForm onSubmit={onSubmit}>{content}</DialogForm> : content}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}

/** Form filling the area under the header (body + footer), for `layout="custom"`. */
export function DialogForm({
  onSubmit,
  children
}: {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit(event)
      }}
    >
      {children}
    </form>
  )
}

/**
 * Scrolling body. `fixedHeight` keeps the dialog the same height whatever the content
 * (dialogs with tabs must not jump when the tab changes); `flush` drops the padding
 * (split panes that pad themselves).
 */
export function DialogBody({
  children,
  fixedHeight = false,
  flush = false
}: {
  children: ReactNode
  fixedHeight?: boolean
  flush?: boolean
}): React.JSX.Element {
  return (
    <div
      className={cx(
        'min-h-0',
        fixedHeight ? 'h-[30rem] shrink' : 'flex-1',
        flush ? 'flex' : 'overflow-auto px-5 py-4'
      )}
    >
      {children}
    </div>
  )
}

/** Underlined tab list right under the header (put a Radix Tabs.List with this class). */
export const DIALOG_TAB_LIST = 'flex shrink-0 flex-wrap gap-x-1 border-b border-border px-3'

/** Trigger of a DIALOG_TAB_LIST tab. */
export const DIALOG_TAB =
  'relative -mb-px border-b-2 border-transparent px-2.5 py-2.5 text-fg-muted hover:text-fg data-[state=active]:border-accent data-[state=active]:font-medium data-[state=active]:text-fg'

/**
 * Bottom row: `start` holds secondary actions and status (Test connection, Delete…), the
 * children the main buttons on the right (Cancel, then the primary action last).
 */
export function DialogFooter({
  start,
  children
}: {
  start?: ReactNode
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-5 py-3">
      {start && <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{start}</div>}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  )
}
