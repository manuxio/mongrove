import { useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import type { QueryText } from '@shared/types/query'
import { Button } from '@renderer/components/ui/Button'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM, MENU_LABEL } from '@renderer/components/ui/menu'
import { ToolbarGroup } from '@renderer/components/ui/Toolbar'
import { useHistoryStore } from '../history/history-store'
import { HistoryIcon, LoadIcon, SaveIcon } from '../history/icons'
import { LoadQueryDialog } from './LoadQueryDialog'
import { SaveQueryDialog } from './SaveQueryDialog'
import { useLibraryStore } from './library-store'

export interface SavedQueriesToolbarGroupProps {
  /** Collection of the tab. */
  target: CollectionRef
  /** The typed query when it is valid (Save, Set default), else null. */
  currentQuery: QueryText | null
  /** Puts a saved query in the fields; `run` runs it. */
  onLoadQuery: (query: QueryText, options: { run: boolean }) => void
}

/**
 * Query tab toolbar: Load / Save query, Default query and History (PROJECT.md §4,
 * features/saved-queries.md, features/query-history.md).
 */
export function SavedQueriesToolbarGroup({
  target,
  currentQuery,
  onLoadQuery
}: SavedQueriesToolbarGroupProps): React.JSX.Element {
  const { t } = useTranslation('library')
  const { t: th } = useTranslation('history')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const { database, collection } = target
  const hasDefault = useLibraryStore((s) =>
    s.defaults.some((d) => d.database === database && d.collection === collection)
  )
  // Pressed while the panel follows the tabs (not pinned to a tree node).
  const historyOpen = useHistoryStore((s) => s.panelOpen && s.pinned === null)

  const setDefault = (query: QueryText | null): void => {
    window.api.library.setDefault({ database, collection, query }).catch(() => {
      // Nothing changed; the menu shows the stored state.
    })
  }

  return (
    <ToolbarGroup>
      <Button variant="ghost" onClick={() => setLoading(true)} title={t('toolbar.loadTooltip')}>
        <LoadIcon className="size-3.5" />
        {t('toolbar.load')}
      </Button>
      <Button
        variant="ghost"
        disabled={!currentQuery}
        onClick={() => setSaving(true)}
        title={t('toolbar.saveTooltip')}
      >
        <SaveIcon className="size-3.5" />
        {t('toolbar.save')}
      </Button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="ghost" title={t('toolbar.defaultTooltip')}>
            {t('toolbar.default')}
            <ChevronDownIcon className="size-3.5" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={4} className={MENU_CONTENT}>
            {hasDefault && (
              <DropdownMenu.Label className={MENU_LABEL}>
                {t('toolbar.defaultActive')}
              </DropdownMenu.Label>
            )}
            <DropdownMenu.Item
              disabled={!currentQuery}
              onSelect={() => setDefault(currentQuery)}
              className={MENU_ITEM}
            >
              {t('toolbar.setDefault')}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              disabled={!hasDefault}
              onSelect={() => setDefault(null)}
              className={MENU_ITEM}
            >
              {t('toolbar.clearDefault')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Button
        variant="ghost"
        aria-pressed={historyOpen}
        onClick={() => {
          const store = useHistoryStore.getState()
          if (historyOpen) store.closePanel()
          else store.openPanel({ scope: 'collection' })
        }}
        title={th('toolbar.historyTooltip')}
      >
        <HistoryIcon className="size-3.5" />
        {th('toolbar.history')}
      </Button>
      <LoadQueryDialog
        open={loading}
        onOpenChange={setLoading}
        database={database}
        collection={collection}
        onLoad={(saved, run) => onLoadQuery(saved.query, { run })}
      />
      {currentQuery && (
        <SaveQueryDialog
          open={saving}
          onOpenChange={setSaving}
          database={database}
          collection={collection}
          query={currentQuery}
        />
      )}
    </ToolbarGroup>
  )
}
