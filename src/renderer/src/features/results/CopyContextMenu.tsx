import type { ReactNode } from 'react'
import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { copyText, shellText } from './value-display'

/** What a right-click refers to: a value, the document containing it and its key. */
export interface CopyTarget {
  value: unknown
  document: unknown
  /** Field name or array index; null for a whole document. */
  key: string | null
}

interface CopyContextMenuProps {
  /** The last right-clicked item; set by the rows in their `onContextMenu`. */
  target: CopyTarget | null
  children: ReactNode
}

const ITEM_CLASS =
  'flex cursor-default select-none items-center rounded px-2 py-1.5 text-fg outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-hover'

/**
 * Context menu of the data views: Copy value / Copy document / Copy key, in shell syntax.
 * One menu wraps the whole view; rows record the target before the menu opens.
 */
export function CopyContextMenu({ target, children }: CopyContextMenuProps): React.JSX.Element {
  const { t } = useTranslation('results')
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          aria-label={t('copy.menuLabel')}
          className="z-50 min-w-44 rounded-md border border-border bg-surface p-1 shadow-lg"
        >
          <ContextMenu.Item
            className={ITEM_CLASS}
            disabled={!target}
            onSelect={() => {
              if (target) copyText(shellText(target.value))
            }}
          >
            {t('copy.value')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={ITEM_CLASS}
            disabled={!target}
            onSelect={() => {
              if (target) copyText(shellText(target.document))
            }}
          >
            {t('copy.document')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={ITEM_CLASS}
            disabled={target?.key == null}
            onSelect={() => {
              if (target?.key != null) copyText(target.key)
            }}
          >
            {t('copy.key')}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
