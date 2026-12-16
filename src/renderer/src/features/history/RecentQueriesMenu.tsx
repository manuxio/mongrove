import { useMemo } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import type { QueryText } from '@shared/types/query'
import { IconButton } from '@renderer/components/ui/IconButton'
import { MENU_CONTENT, MENU_ITEM, MENU_LABEL, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { recentQueries } from './history-model'
import { useHistoryStore } from './history-store'
import { HistoryIcon } from './icons'
import { QueryTextLine } from './QueryTextLine'

const MAX_ITEMS = 10

/**
 * Clock button next to the Query field: the latest queries run on this collection
 * (features/query-history.md, "History in the Query field"). Picking one fills the fields.
 */
export function RecentQueriesMenu({
  target,
  onPick
}: {
  target: CollectionRef
  onPick: (query: QueryText) => void
}): React.JSX.Element {
  const { t } = useTranslation('history')
  const entries = useHistoryStore((s) => s.entries)
  const recent = useMemo(() => recentQueries(entries, target, MAX_ITEMS), [entries, target])

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton label={t('recent.button')}>
          <HistoryIcon />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className={`${MENU_CONTENT} max-h-96 w-[min(36rem,calc(100vw-2rem))]`}
        >
          <DropdownMenu.Label className={MENU_LABEL}>{t('recent.title')}</DropdownMenu.Label>
          {recent.length === 0 && <p className="px-2 py-1.5 text-fg-muted">{t('recent.empty')}</p>}
          {recent.map((entry) =>
            entry.query ? (
              <DropdownMenu.Item
                key={entry.id}
                className={MENU_ITEM}
                onSelect={() => entry.query && onPick(entry.query)}
              >
                <QueryTextLine query={entry.query} className="line-clamp-2 min-w-0" />
              </DropdownMenu.Item>
            ) : null
          )}
          <DropdownMenu.Separator className={MENU_SEPARATOR} />
          <DropdownMenu.Item
            className={MENU_ITEM}
            onSelect={() => useHistoryStore.getState().openPanel({ scope: 'collection' })}
          >
            {t('recent.showAll')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
