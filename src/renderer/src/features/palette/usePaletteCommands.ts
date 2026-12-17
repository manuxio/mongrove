import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { ThemeState } from '@renderer/app/theme'
import { useAppMode } from '@renderer/platform/mode'
import { canAdminister, canWrite } from '../access/permissions'
import { useAdminDialog } from '../admin/dialog-store'
import { openBulkForCollection } from '../bulk/bulk-store'
import { useConnectionsStore, useOpenConnections } from '../connections/store'
import { useExplorerStore } from '../explorer/store'
import { buildTree } from '../explorer/tree-model'
import { useHistoryStore } from '../history/history-store'
import { useImportExportDialog } from '../import-export/dialog-store'
import { useJobsStore } from '../import-export/jobs-store'
import { useMcpDialog } from '../mcp/dialog-store'
import { updateQueryTab } from '../query/store'
import { updateAggregationTab } from '../aggregation/store'
import { useSettingsDialog } from '../settings/dialog-store'
import { openShell } from '../shell/open'
import { useActiveShellTarget } from '../shell/useActiveShellTarget'
import { requestCloseTab, requestCloseTabs } from '../tabs/close-guard'
import { useTabsStore } from '../tabs/store'
import { isCollectionTab } from '../tabs/types'
import { canMoveToNewWindow, moveTabToNewWindow } from '../tabs/transfer'
import { ALL_DATABASES } from '../tabs/types'
import type { CommandItem } from './palette-sources'

/** Drops the cached tree of every connected connection; expanded nodes reload. */
function refreshTree(connectionIds: readonly string[]): void {
  const explorer = useExplorerStore.getState()
  const roots = buildTree(
    connectionIds.map((connectionId) => ({ connectionId, name: '', connected: true })),
    { databases: {}, contents: {}, indexes: {} }
  )
  for (const root of roots) explorer.refresh(root)
}

/**
 * The commands the palette offers: the actions of the app's buttons, menus and shortcuts
 * (features/command-palette.md, "Commands"). Commands that cannot run now (no tab, no
 * connection) are left out.
 */
export function usePaletteCommands(theme: ThemeState): CommandItem[] {
  const { t } = useTranslation('palette')
  const access = useAppMode(useShallow((s) => ({ mode: s.mode, user: s.user })))
  const serverMode = access.mode === 'server'
  const { tabs, activeTabId } = useTabsStore(
    useShallow((s) => ({ tabs: s.tabs, activeTabId: s.activeTabId }))
  )
  const historyOpen = useHistoryStore((s) => s.panelOpen)
  const statuses = useConnectionsStore((s) => s.statuses)
  const openConnections = useOpenConnections()
  const connected = openConnections
    .map((c) => c.config.id)
    .filter((id) => statuses[id]?.state === 'connected')
  const active = tabs.find((tab) => tab.id === activeTabId) ?? null
  const shellTarget = useActiveShellTarget()
  const savedConnections = useConnectionsStore((s) => s.saved)
  const hasJobs = useJobsStore((s) => Object.keys(s.jobs).length > 0)

  const commands: CommandItem[] = []
  const add = (id: string, label: string, run: () => void, shortcut?: string): void => {
    commands.push({ id: `command:${id}`, kind: 'command', label, run, shortcut })
  }

  add('connect', t('command.connect'), () => useConnectionsStore.getState().openManager())
  if (active?.kind === 'query') {
    const tabId = active.id
    add(
      'runQuery',
      t('command.runQuery'),
      // The query tab runs its query when `autoRun` is set (as when opened from the tree).
      () => updateQueryTab(tabId, (state) => ({ ...state, autoRun: true })),
      t('shortcut.runQuery')
    )
  }
  // Chart view of the active query or aggregation tab (features/query-charts.md).
  if (active?.kind === 'query') {
    const tabId = active.id
    add('showChart', t('charts:palette.show'), () =>
      updateQueryTab(tabId, (state) => ({ ...state, resultTab: 'chart' }))
    )
  }
  if (active?.kind === 'aggregation') {
    const tabId = active.id
    add('showChart', t('charts:palette.show'), () =>
      updateAggregationTab(tabId, (state) => ({ ...state, resultTab: 'chart' }))
    )
  }
  // Import / export (features/import-export.md) of the active tab's collection.
  if (active && isCollectionTab(active)) {
    const { connectionId, database, collection } = active
    const writable = canWrite(
      access,
      savedConnections.find((c) => c.config.id === connectionId)
    )
    add('export', t('importExport:palette.export'), () =>
      useImportExportDialog
        .getState()
        .openExport({ origin: 'tree', connectionId, database, collection })
    )
    add('import', t('importExport:palette.import'), () =>
      useImportExportDialog.getState().openImport({
        connectionId,
        database,
        collection,
        tabReadOnly: active.readOnly || !writable
      })
    )
  }
  // Bulk changes (features/bulk-changes.md) of the active query tab's collection, when it
  // can be changed.
  if (active?.kind === 'query') {
    const { connectionId, database, collection } = active
    const writable = canWrite(
      access,
      savedConnections.find((c) => c.config.id === connectionId)
    )
    if (!active.readOnly && writable) {
      const ref = { connectionId, database, collection }
      add('bulkUpdate', t('bulk:palette.update', { collection }), () =>
        openBulkForCollection(ref, 'update')
      )
      add('bulkDelete', t('bulk:palette.delete', { collection }), () =>
        openBulkForCollection(ref, 'delete')
      )
    }
  }
  if (hasJobs) {
    add('jobs', t('importExport:palette.jobs'), () => useJobsStore.getState().setPopoverOpen(true))
  }
  if (shellTarget) {
    const target = shellTarget
    add('openShell', t('command.openShell'), () => void openShell(target))
  }
  // Users and roles of every connected connection (features/users-and-roles.md).
  for (const connection of openConnections) {
    const connectionId = connection.config.id
    if (statuses[connectionId]?.state !== 'connected') continue
    add(
      `openUsers:${connectionId}`,
      t('command.openUsers', { connection: connection.config.name }),
      () => useTabsStore.getState().openUsersTab({ connectionId, database: ALL_DATABASES })
    )
  }
  if (connected.length > 0)
    add('refreshTree', t('command.refreshTree'), () => refreshTree(connected))
  // Server status of each connected connection, profiler of the active tab's database.
  for (const connection of openConnections) {
    const connectionId = connection.config.id
    if (statuses[connectionId]?.state !== 'connected') continue
    add(
      `serverStatus:${connectionId}`,
      t('command.serverStatus', { connection: connection.config.name }),
      () => void useTabsStore.getState().openServerStatusTab(connectionId)
    )
  }
  // Server status and Users and roles tabs have no real database of their own.
  if (
    active &&
    active.kind !== 'serverStatus' &&
    active.kind !== 'users' &&
    statuses[active.connectionId]?.state === 'connected'
  ) {
    const ref = { connectionId: active.connectionId, database: active.database }
    add('profiler', t('command.profiler', { database: ref.database }), () => {
      useTabsStore.getState().openProfilerTab(ref)
    })
    // Statistics and schema analysis (features/database-statistics.md,
    // features/schema-analysis.md): they only open a tab.
    add('databaseStats', t('insights:palette.databaseStats', { database: ref.database }), () => {
      useTabsStore.getState().openDatabaseStatsTab(ref)
    })
    if (isCollectionTab(active)) {
      const collectionRef = { ...ref, collection: active.collection }
      add(
        'collectionStats',
        t('insights:palette.collectionStats', { collection: active.collection }),
        () => useTabsStore.getState().openCollectionStatsTab(collectionRef)
      )
      add('schema', t('insights:palette.schema', { collection: active.collection }), () =>
        useTabsStore.getState().openSchemaTab(collectionRef)
      )
    }
  }
  add('treeTextSize', t('command.treeTextSize'), () => useExplorerStore.getState().cycleTextSize())
  add(
    'toggleHistory',
    historyOpen ? t('command.hideHistory') : t('command.showHistory'),
    () => useHistoryStore.getState().togglePanel(),
    t('shortcut.toggleHistory')
  )
  if (active) {
    const tabId = active.id
    add('closeTab', t('command.closeTab'), () => requestCloseTab(tabId), t('shortcut.closeTab'))
    if (tabs.length > 1) {
      add('closeOtherTabs', t('command.closeOtherTabs'), () => {
        void requestCloseTabs(tabId, 'others')
      })
    }
    add('closeAllTabs', t('command.closeAllTabs'), () => void requestCloseTabs(tabId, 'all'))
  }
  if (tabs.length > 1) {
    add(
      'nextTab',
      t('command.nextTab'),
      () => useTabsStore.getState().cycleTabs(1),
      t('shortcut.nextTab')
    )
    add(
      'previousTab',
      t('command.previousTab'),
      () => useTabsStore.getState().cycleTabs(-1),
      t('shortcut.previousTab')
    )
  }
  // Browser tabs cannot exchange tabs (server mode).
  if (!serverMode && active && canMoveToNewWindow()) {
    const tabId = active.id
    add('moveTab', t('command.moveTabToNewWindow'), () => void moveTabToNewWindow(tabId))
  }
  add(
    'newWindow',
    t('command.newWindow'),
    () => void window.api.windows.open({ tabs: [] }).catch(() => undefined),
    serverMode ? undefined : t('shortcut.newWindow')
  )
  add('toggleTheme', theme.isDark ? t('command.lightTheme') : t('command.darkTheme'), () =>
    theme.setTheme(theme.isDark ? 'light' : 'dark')
  )
  add(
    'settings',
    t('command.settings'),
    () => useSettingsDialog.getState().open(),
    t('shortcut.settings')
  )
  if (serverMode && access.user) {
    add('mcp', t('command.mcp'), () => useMcpDialog.getState().open())
    if (canAdminister(access)) {
      add('administration', t('command.administration'), () => useAdminDialog.getState().open())
    }
  }
  return commands
}
