import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { CompletionItem } from '@shared/query/completion'
import { Button } from '@renderer/components/ui/Button'
import { cx } from '@renderer/components/ui/cx'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { MENU_ITEM } from '@renderer/components/ui/menu'
import type { SchemaEntry } from './schema-cache'

const WIDTH_PX = 320
const MAX_HEIGHT_PX = 240
const MARGIN_PX = 8

export interface CompletionPopupProps {
  listId: string
  items: CompletionItem[]
  active: number
  entry: SchemaEntry | undefined
  /** Viewport position of the caret line. */
  anchor: { left: number; top: number; height: number }
  onActivate: (index: number) => void
  onAccept: (index: number) => void
  onRefresh: () => void
}

export function optionId(listId: string, index: number): string {
  return `${listId}-option-${index}`
}

/**
 * Suggestion list under the caret. Focus stays in the field: the list is driven by the
 * field's keys (aria-activedescendant) and mouse presses never take the focus.
 */
export function CompletionPopup({
  listId,
  items,
  active,
  entry,
  anchor,
  onActivate,
  onAccept,
  onRefresh
}: CompletionPopupProps): React.JSX.Element {
  const { t } = useTranslation('autocomplete')
  const listRef = useRef<HTMLUListElement>(null)

  useLayoutEffect(() => {
    const option = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    option?.scrollIntoView({ block: 'nearest' })
  }, [active, items])

  const left = Math.max(MARGIN_PX, Math.min(anchor.left, window.innerWidth - WIDTH_PX - MARGIN_PX))
  const below = anchor.top + anchor.height + 2
  const fitsBelow = below + MAX_HEIGHT_PX + 40 < window.innerHeight
  const position: React.CSSProperties = fitsBelow
    ? { left, top: below }
    : { left, bottom: window.innerHeight - anchor.top + 2 }

  const total = entry?.sample?.sampled ?? 0
  const keepFocus = (event: React.MouseEvent): void => event.preventDefault()

  return createPortal(
    <div
      className="fixed z-50 flex flex-col overflow-hidden rounded-panel border border-border bg-popover text-fg shadow-lg"
      style={{ ...position, width: WIDTH_PX }}
      onMouseDown={keepFocus}
    >
      {items.length > 0 && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={t('list.label')}
          className="overflow-y-auto p-1"
          style={{ maxHeight: MAX_HEIGHT_PX }}
        >
          {items.map((item, index) => (
            <li
              key={`${item.kind}:${item.label}`}
              id={optionId(listId, index)}
              role="option"
              aria-selected={index === active}
              title={
                item.count !== null ? t('list.presence', { count: item.count, total }) : undefined
              }
              className={cx(MENU_ITEM, 'justify-between', index === active && 'bg-hover')}
              onMouseMove={() => index !== active && onActivate(index)}
              onClick={() => onAccept(index)}
            >
              <span className="min-w-0 truncate font-mono">{item.label}</span>
              <span className="shrink-0 truncate text-ui-sm text-fg-muted">
                {item.kind === 'operator' ? t('list.operator') : item.types.slice(0, 3).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div
        className={cx(
          'flex items-center justify-between gap-2 px-2 py-1 text-ui-xs text-fg-muted',
          items.length > 0 && 'border-t border-border'
        )}
      >
        <span role="status" className="flex min-w-0 items-center gap-1.5">
          {entry?.status === 'loading' && <SpinnerIcon className="size-3 shrink-0" />}
          {entry?.status === 'loading'
            ? t('list.loading')
            : entry?.status === 'error'
              ? t('list.failed')
              : entry?.status === 'ready'
                ? entry.sample.truncated
                  ? `${t('list.sampled', { count: total })} · ${t('list.truncated')}`
                  : t('list.sampled', { count: total })
                : null}
        </span>
        <Button
          variant="link"
          size="sm"
          title={t('list.refreshTooltip')}
          disabled={entry?.status === 'loading'}
          onClick={onRefresh}
          tabIndex={-1}
        >
          {t('list.refresh')}
        </Button>
      </div>
    </div>,
    document.body
  )
}
