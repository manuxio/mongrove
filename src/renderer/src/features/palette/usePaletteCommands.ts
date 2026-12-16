import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { ThemeState } from '@renderer/app/theme'
import { useAppMode } from '@renderer/platform/mode'
import { canAdminister } from '../access/permissions'
import { useAdminDialog } from '../admin/dialog-store'
import { useConnectionsStore, useOpenConnections } from '../connections/store'
import { useExplorerStore } from '../explorer/store'
import { buildTree } from '../explorer/tree-model'
import { useHistoryStore } from '../history/history-store'
import { useMcpDialog } from '../mcp/dialog-store'
import { updateQueryTab } from '../query/store'
import { useSettingsDialog } from '../settings/dialog-store'
import { openShell } from '../shell/open'
import { useActiveShellTarget } from '../shell/useActiveShellTarget'
import { requestCloseTab, requestCloseTabs } from '../tabs/close-guard'
import { useTabsStore } from '../tabs/store'
import { canMoveToNewWindow, moveTabToNewWindow } from '../tabs/transfer'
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
  const connectedNamed = useOpenConnections()
    .filter((c) => statuses[c.config.id]?.state === 'connected')
    .map((c) => ({ id: c.config.id, name: c.config.name }))
  const connected = connectedNamed.map((c) => c.id)
  const active = tabs.find((tab) => tab.id === activeTabId) ?? null
  const shellTarget = useActiveShellTarget()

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
  if (shellTarget) {
    const target = shellTarget
    add('openShell', t('command.openShell'), () => void openShell(target))
  }
  if (connected.length > 0)
    add('refreshTree', t('command.refreshTree'), () => refreshTree(connected))
  // Server status of each connected connection, profiler of the active tab's database.
  for (const connection of connectedNamed) {
    add(
      `serverStatus:${connection.id}`,
      t('command.serverStatus', { connection: connection.name }),
      () => void useTabsStore.getState().openServerStatusTab(connection.id)
    )
  }
  if (
    active &&
    active.kind !== 'serverStatus' &&
    statuses[active.connectionId]?.state === 'connected'
  ) {
    const ref = { connectionId: active.connectionId, database: active.database }
    add('profiler', t('command.profiler', { database: ref.database }), () => {
      useTabsStore.getState().openProfilerTab(ref)
    })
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
