import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { ThemeState } from '@renderer/app/theme'
import { Dialog, DialogFooter } from '@renderer/components/ui/Dialog'
import { SearchField } from '@renderer/components/ui/SearchField'
import { useFormat } from '@renderer/lib/i18n'
import { useConnectionsStore, useOpenConnections } from '../connections/store'
import { useExplorerStore } from '../explorer/store'
import { useHistoryStore } from '../history/history-store'
import { openQuery } from '../history/reopen'
import { useTabsStore } from '../tabs/store'
import { isCollectionTab } from '../tabs/types'
import { moveActive, rankItems } from './palette-model'
import { collectionItems, historyItems, type AnyPaletteItem, type TabItem } from './palette-sources'
import { isPaletteShortcut, usePaletteStore } from './palette-store'
import { PaletteOption } from './PaletteOption'
import { usePaletteCommands } from './usePaletteCommands'

/** Most entries per group while searching; with an empty search, fewer collections and queries. */
const GROUP_LIMIT = 50
const EMPTY_LIMITS = { collection: 8, history: 8 }
/** History entries searched (newest first, repeated queries dropped). */
const HISTORY_MAX = 300
const PAGE_STEP = 8

/**
 * Ctrl+K (Cmd+K) opens and closes the palette from anywhere, also from a text field or an
 * editor (capture phase), and keeps the browser from handling it (server mode).
 */
function usePaletteShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.isComposing || !isPaletteShortcut(event)) return
      event.preventDefault()
      event.stopPropagation()
      usePaletteStore.getState().toggle()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}

/**
 * Command palette (PROJECT.md §7, features/command-palette.md): one searchable list of
 * commands, open tabs, collections of the loaded tree and query history.
 */
export function CommandPalette({ theme }: { theme: ThemeState }): React.JSX.Element {
  const { t } = useTranslation('palette')
  usePaletteShortcut()
  const isOpen = usePaletteStore((s) => s.isOpen)
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => (open ? usePaletteStore.getState().open() : close())}
      title={t('title')}
      layout="custom"
      size="md"
    >
      <PaletteContent theme={theme} />
    </Dialog>
  )
}

function close(): void {
  usePaletteStore.getState().close()
}

function useTabItems(): TabItem[] {
  const { t } = useTranslation([
    'palette',
    'indexes',
    'aggregation',
    'shell',
    'gridfs',
    'users',
    'serverStatus',
    'insights'
  ])
  const { tabs, activeTabId } = useTabsStore(
    useShallow((s) => ({ tabs: s.tabs, activeTabId: s.activeTabId }))
  )
  const saved = useConnectionsStore((s) => s.saved)
  return tabs.map((tab) => {
    const connectionName = saved.find((c) => c.config.id === tab.connectionId)?.config.name ?? ''
    const label =
      tab.kind === 'users'
        ? t('users:tabTitle', { connection: connectionName })
        : tab.kind === 'shell'
          ? t('shell:tabTitle', { connection: connectionName })
          : tab.kind === 'gridfs'
            ? t('gridfs:tabTitle', { bucket: tab.bucket })
            : tab.kind === 'serverStatus'
              ? t('serverStatus:tabTitle', { connection: connectionName })
              : tab.kind === 'profiler'
                ? t('serverStatus:profiler.tabTitle', { database: tab.database })
                : tab.kind === 'databaseStats'
                  ? t('insights:database.tabTitle', { database: tab.database })
                  : tab.kind === 'collectionStats'
                    ? t('insights:collection.tabTitle', { collection: tab.collection })
                    : tab.kind === 'schema'
                      ? t('insights:schema.tabTitle', { collection: tab.collection })
                      : tab.kind === 'indexes'
                        ? t('indexes:tabTitle', { collection: tab.collection })
                        : tab.kind === 'aggregation'
                          ? t('aggregation:tabTitle', { collection: tab.collection })
                          : tab.collection
    const place =
      tab.kind === 'users'
        ? t('users:paletteKeywords')
        : tab.kind === 'gridfs'
          ? `${tab.database}.${tab.bucket}`
          : isCollectionTab(tab)
            ? `${tab.database}.${tab.collection}`
            : tab.database
    return {
      id: `tab:${tab.id}`,
      kind: 'tab',
      label,
      keywords: `${place} ${connectionName}`,
      tabId: tab.id,
      ref: { connectionId: tab.connectionId, database: tab.database },
      connectionName,
      active: tab.id === activeTabId
    }
  })
}

function useSourceItems(theme: ThemeState): AnyPaletteItem[] {
  const commands = usePaletteCommands(theme)
  const tabs = useTabItems()
  const openConnections = useOpenConnections()
  const statuses = useConnectionsStore((s) => s.statuses)
  const contents = useExplorerStore((s) => s.contents)
  const entries = useHistoryStore((s) => s.entries)

  useEffect(() => {
    void useHistoryStore.getState().init()
  }, [])

  const collections = useMemo(
    () =>
      collectionItems(
        openConnections
          .filter((c) => statuses[c.config.id]?.state === 'connected')
          .map((c) => ({ connectionId: c.config.id, name: c.config.name })),
        contents
      ),
    [openConnections, statuses, contents]
  )
  const history = useMemo(() => historyItems(entries, HISTORY_MAX), [entries])

  return [...commands, ...tabs, ...collections, ...history]
}

function run(item: AnyPaletteItem): void {
  close()
  switch (item.kind) {
    case 'command':
      item.run()
      break
    case 'tab':
      useTabsStore.getState().activateTab(item.tabId)
      break
    case 'collection':
      // Same as a double-click in the tree.
      if (item.bucket) {
        useTabsStore.getState().openGridFsTab({
          connectionId: item.ref.connectionId,
          database: item.ref.database,
          bucket: item.ref.collection
        })
      } else useTabsStore.getState().openQueryTab(item.ref)
      break
    case 'history':
      // Same as "Open" in the history panel.
      openQuery(item.ref, item.query)
      break
  }
}

function PaletteContent({ theme }: { theme: ThemeState }): React.JSX.Element {
  const { t } = useTranslation('palette')
  const { formatDateTime } = useFormat()
  const [input, setInput] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const baseId = useId()
  const listId = `${baseId}-list`
  const optionId = (index: number): string => `${baseId}-option-${index}`

  const items = useSourceItems(theme)
  const groups = rankItems(items, input, { limit: GROUP_LIMIT, emptyLimits: EMPTY_LIMITS })
  const flat = groups.flatMap((group) => group.items)
  const active = flat.length === 0 ? -1 : Math.min(Math.max(activeIndex, 0), flat.length - 1)

  // The search field takes the focus (before the dialog focuses its first button).
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' })
    // `optionId` only depends on `baseId`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, baseId])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    const last = flat.length - 1
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault()
        setActiveIndex(moveActive(active, event.key === 'ArrowDown' ? 1 : -1, flat.length))
        break
      case 'PageDown':
        event.preventDefault()
        setActiveIndex(Math.min(active + PAGE_STEP, last))
        break
      case 'PageUp':
        event.preventDefault()
        setActiveIndex(Math.max(active - PAGE_STEP, 0))
        break
      case 'Enter': {
        const ranked = flat[active]
        if (!ranked) return
        event.preventDefault()
        run(ranked.item)
        break
      }
    }
  }

  const detailOf = (item: AnyPaletteItem): string | undefined => {
    switch (item.kind) {
      case 'command':
        return undefined
      case 'tab':
        return item.active
          ? t('tab.current', { database: item.ref.database, connection: item.connectionName })
          : t('tab.detail', { database: item.ref.database, connection: item.connectionName })
      case 'collection':
        if (item.bucket) {
          return t('gridfs:palette.detail', {
            database: item.ref.database,
            connection: item.connectionName
          })
        }
        return t('collection.detail', {
          database: item.ref.database,
          connection: item.connectionName
        })
      case 'history':
        return t('history.detail', {
          database: item.ref.database,
          collection: item.ref.collection,
          connection: item.entry.connectionName,
          time: formatDateTime(new Date(item.entry.at), {
            dateStyle: 'short',
            timeStyle: 'short'
          })
        })
    }
  }

  return (
    <>
      <div className="shrink-0 border-b border-border px-5 py-3">
        <SearchField
          ref={inputRef}
          label={t('searchLabel')}
          placeholder={t('placeholder')}
          value={input}
          onChange={(event) => {
            setInput(event.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label={t('listLabel')}
        className="h-[min(26rem,60vh)] min-h-0 overflow-y-auto p-2"
      >
        {flat.length === 0 && <p className="px-3 py-6 text-center text-fg-muted">{t('empty')}</p>}
        {groups.map((group, groupIndex) => {
          const headingId = `${baseId}-group-${group.kind}`
          // Position of the group's first item in the flat list.
          const offset = groups
            .slice(0, groupIndex)
            .reduce((sum, previous) => sum + previous.items.length, 0)
          return (
            <div key={group.kind} role="group" aria-labelledby={headingId} className="pb-1">
              <div id={headingId} className="px-3 pt-2 pb-1 text-ui-sm font-semibold text-fg-muted">
                {t(`group.${group.kind}`)}
              </div>
              {group.items.map((ranked, itemIndex) => {
                const position = offset + itemIndex
                return (
                  <PaletteOption
                    key={ranked.item.id}
                    id={optionId(position)}
                    item={ranked.item}
                    indices={ranked.indices}
                    detail={detailOf(ranked.item)}
                    selected={position === active}
                    onHover={() => setActiveIndex(position)}
                    onChoose={() => run(ranked.item)}
                  />
                )
              })}
            </div>
          )
        })}
      </div>
      <span role="status" className="sr-only">
        {t('resultCount', { count: flat.length })}
      </span>
      <DialogFooter start={<span className="text-ui-sm text-fg-muted">{t('hint')}</span>} />
    </>
  )
}
