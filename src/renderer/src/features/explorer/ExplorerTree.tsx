import { useVirtualizer } from '@tanstack/react-virtual'
import { ContextMenu } from 'radix-ui'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent
} from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '../../components/ui/menu'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { DatabaseIcon } from '../../components/ui/icons'
import type { StatusDotState } from '../../components/ui/Badge'
import type { ConnectionStatus } from '@shared/types/connection'
import { useConnectionsStore, useOpenConnections } from '../connections/store'
import {
  dropFiles,
  draggingFiles,
  handlePasteEvent,
  pasteFromClipboard
} from '../documents/paste/paste-events'
import { useTabsStore } from '../tabs/store'
import { useExplorerStore } from './store'
import { buildTree, flattenTree, type TreeNode, type TreeRow } from './tree-model'
import { revealStep } from './reveal'
import { TREE_SIZES, TreeRowView } from './TreeRowView'
import { useDensity, rowHeight } from '../../app/density'
import { copyText } from '@renderer/lib/clipboard'
import { ShowHistoryMenuItem, showNodeHistory } from '../history/tree-history'
import { DatabaseAdminDialogs } from '../database-admin/DatabaseAdminDialogs'
import { DatabaseAdminMenuItems } from '../database-admin/DatabaseAdminMenuItems'
import { ImportExportMenuItems } from '../import-export/ImportExportMenuItems'
import { BulkTreeMenuItems } from '../bulk/BulkTreeMenuItems'
import { OpenShellMenuItem } from '../shell/OpenShellMenuItem'
import { ServerStatusMenuItems } from '../server-status/ServerStatusMenuItems'
import { openUsers, UsersMenuItem } from '../users/UsersMenuItem'
import { InsightsMenuItems } from '../insights/InsightsMenuItems'

type NodeRow = Extract<TreeRow, { type: 'node' }>

const isNodeRow = (row: TreeRow | undefined): row is NodeRow => row?.type === 'node'

function openCollection(node: TreeNode): void {
  if (node.kind === 'collection') useTabsStore.getState().openQueryTab(node.ref)
  // The Indexes node and its indexes open the index management (features/indexes.md).
  else if (node.kind === 'indexes' || node.kind === 'index') {
    useTabsStore.getState().openIndexesTab(node.ref)
  }
  // The Collection history node opens the history panel (features/query-history.md).
  else if (node.kind === 'history') showNodeHistory(node)
  // Server status of the connection (features/server-status.md).
  else if (node.kind === 'serverStatus') {
    useTabsStore.getState().openServerStatusTab(node.connectionId)
  }
  // Users and roles of the connection, all databases (features/users-and-roles.md).
  else if (node.kind === 'users') openUsers(node)
  // A GridFS bucket opens its files (features/gridfs.md).
  else if (node.kind === 'bucket') {
    useTabsStore.getState().openGridFsTab({
      connectionId: node.connectionId,
      database: node.database,
      bucket: node.name
    })
  }
}

/** Nodes whose menu offers *Manage indexes* (views have no indexes). */
/** The dot of a connection row: a lost connection (still open) shows amber. */
function dotState(status: ConnectionStatus | undefined): StatusDotState | undefined {
  if (!status) return undefined
  return status.state === 'connected' && status.lostSince !== undefined ? 'lost' : status.state
}

function hasIndexes(node: TreeNode): boolean {
  if (node.kind === 'collection') return node.collectionType !== 'view'
  return node.kind === 'indexes' || node.kind === 'index'
}

/**
 * Side tree of open connections (PROJECT.md §2): lazy loading, + / − expanders, keyboard
 * navigation, F5 refresh when focused, context menu, search filter, virtualised rows.
 */
export function ExplorerTree(): React.JSX.Element {
  const { t } = useTranslation('explorer')
  const openConnections = useOpenConnections()
  const statuses = useConnectionsStore((s) => s.statuses)
  const openManager = useConnectionsStore((s) => s.openManager)
  const { databases, contents, indexes, loads, expanded, filter, selectedId, textSize } =
    useExplorerStore(
      useShallow((s) => ({
        databases: s.databases,
        contents: s.contents,
        indexes: s.indexes,
        loads: s.loads,
        expanded: s.expanded,
        filter: s.filter,
        selectedId: s.selectedId,
        textSize: s.textSize
      }))
    )
  const { select, setExpanded, load, refresh, reveal } = useExplorerStore(
    useShallow((s) => ({
      select: s.select,
      setExpanded: s.setExpanded,
      load: s.load,
      refresh: s.refresh,
      reveal: s.reveal
    }))
  )
  const revealTarget = useExplorerStore((s) => s.revealTarget)

  const connectionsById = useMemo(
    () => new Map(openConnections.map((c) => [c.config.id, c])),
    [openConnections]
  )
  const roots = useMemo(
    () =>
      buildTree(
        openConnections.map((c) => ({
          connectionId: c.config.id,
          name: c.config.name,
          connected: statuses[c.config.id]?.state === 'connected'
        })),
        { databases, contents, indexes }
      ),
    [openConnections, statuses, databases, contents, indexes]
  )
  const { rows, pending } = useMemo(
    () => flattenTree(roots, { expanded, loads, filter }),
    [roots, expanded, loads, filter]
  )

  // Lazy loading: fetch what expanded nodes need.
  const pendingKey = pending.join('\n')
  useEffect(() => {
    for (const key of pending) void load(key)
    // `pendingKey` stands for `pending`, which is a new array on every flatten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey, load])

  // Stable DOM ids for aria-activedescendant (node ids may contain any character).
  const baseId = useId()
  const domIds = useRef(new Map<string, string>())
  const domIdOf = useCallback(
    (id: string): string => {
      let domId = domIds.current.get(id)
      if (!domId) {
        domId = `${baseId}-${domIds.current.size}`
        domIds.current.set(id, domId)
      }
      return domId
    },
    [baseId]
  )

  const size = TREE_SIZES[textSize] ?? TREE_SIZES[1]
  const density = useDensity()
  const height = rowHeight(size.height, density)
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => height,
    overscan: 12
  })
  useEffect(() => virtualizer.measure(), [height, virtualizer])

  const selectedIndex = rows.findIndex((r) => isNodeRow(r) && r.node.id === selectedId)
  const selectedRow = rows[selectedIndex]
  const selectedNode = isNodeRow(selectedRow) ? selectedRow.node : null

  const selectIndex = (index: number): void => {
    const row = rows[index]
    if (!isNodeRow(row)) return
    select(row.node.id)
    virtualizer.scrollToIndex(index, { align: 'auto' })
  }

  /** Next node row from `from` in direction `step` (status rows are skipped). */
  const findNodeRow = (from: number, step: 1 | -1): number => {
    for (let i = from + step; i >= 0 && i < rows.length; i += step) {
      if (isNodeRow(rows[i])) return i
    }
    return -1
  }

  // The tree follows the selected tab (features/tree-follows-tab.md): expand the ancestors as
  // their data arrive, then select the node and scroll it into view. Focus stays where it is.
  useEffect(() => {
    if (!revealTarget) return
    const connected = statuses[revealTarget.connectionId]?.state === 'connected'
    const step = revealStep(revealTarget, { databases, contents, indexes }, loads, connected)
    const collapsed = step.expand.filter((id) => expanded[id] !== true)
    for (const id of collapsed) setExpanded(id, true)
    // Newly expanded rows appear on the next render: look for the node then.
    if (step.select === null || collapsed.length > 0) return
    const index = rows.findIndex((r) => isNodeRow(r) && r.node.id === step.select)
    if (index !== -1) {
      select(step.select)
      virtualizer.scrollToIndex(index, { align: 'auto' })
    }
    // Not shown (hidden by the search filter, or its connection is not open): nothing to do.
    if (step.final) reveal(null)
  }, [
    revealTarget,
    statuses,
    databases,
    contents,
    indexes,
    loads,
    expanded,
    rows,
    setExpanded,
    select,
    reveal,
    virtualizer
  ])

  const onToggle = useCallback(
    (id: string, expand: boolean) => setExpanded(id, expand),
    [setExpanded]
  )
  const onRetry = useCallback((key: string) => void load(key), [load])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const row = isNodeRow(selectedRow) ? selectedRow : null
    let handled = true
    switch (e.key) {
      case 'ArrowDown': {
        const next = row ? findNodeRow(selectedIndex, 1) : findNodeRow(-1, 1)
        if (next !== -1) selectIndex(next)
        break
      }
      case 'ArrowUp': {
        const next = row ? findNodeRow(selectedIndex, -1) : findNodeRow(rows.length, -1)
        if (next !== -1) selectIndex(next)
        break
      }
      case 'Home':
        selectIndex(findNodeRow(-1, 1))
        break
      case 'End':
        selectIndex(findNodeRow(rows.length, -1))
        break
      case 'ArrowRight':
        if (row?.expandable && !row.expanded) setExpanded(row.node.id, true)
        else if (row?.expanded) {
          const child = rows[selectedIndex + 1]
          if (isNodeRow(child) && child.parentId === row.node.id) selectIndex(selectedIndex + 1)
        }
        break
      case 'ArrowLeft':
        if (row?.expanded && expanded[row.node.id]) setExpanded(row.node.id, false)
        else if (row?.parentId) {
          const parent = rows.findIndex((r) => isNodeRow(r) && r.node.id === row.parentId)
          if (parent !== -1) selectIndex(parent)
        }
        break
      case 'Enter':
        if (
          row?.node.kind === 'collection' ||
          row?.node.kind === 'history' ||
          row?.node.kind === 'serverStatus' ||
          row?.node.kind === 'users' ||
          row?.node.kind === 'bucket'
        ) {
          openCollection(row.node)
        } else if (row?.expandable) setExpanded(row.node.id, !row.expanded)
        break
      case 'F5':
        // F5 refreshes the selected node only while the focus is in the tree (§2, §4).
        if (row) refresh(row.node)
        break
      default:
        handled = false
    }
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  // Context menu: on the row under the pointer, or on the selected row (keyboard).
  const [menuNode, setMenuNode] = useState<TreeNode | null>(null)
  const onContextMenu = (e: MouseEvent<HTMLDivElement>): void => {
    const id = (e.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset['nodeId']
    const row = id ? rows.find((r) => isNodeRow(r) && r.node.id === id) : selectedRow
    if (!isNodeRow(row) || row.node.kind === 'history') {
      e.preventDefault()
      setMenuNode(null)
      return
    }
    select(row.node.id)
    setMenuNode(row.node)
  }

  // Paste documents (features/paste-documents.md): Ctrl+V on the selected collection, or
  // files dropped on a collection row.
  const collectionAt = (e: { target: EventTarget }): TreeNode | null => {
    const id = (e.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset['nodeId']
    const row = id ? rows.find((r) => isNodeRow(r) && r.node.id === id) : undefined
    return isNodeRow(row) && row.node.kind === 'collection' ? row.node : null
  }
  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>): void => {
    if (selectedNode?.kind === 'collection') handlePasteEvent(e, selectedNode.ref)
  }
  const onDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    if (draggingFiles(e) && collectionAt(e)) e.preventDefault()
  }
  const onDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    const node = draggingFiles(e) ? collectionAt(e) : null
    if (node?.kind !== 'collection') return
    e.preventDefault()
    select(node.id)
    void dropFiles(e, node.ref)
  }

  if (openConnections.length === 0) {
    return (
      <EmptyState icon={<DatabaseIcon />} title={t('emptyTitle')} message={t('emptyMessage')}>
        <Button variant="primary" onClick={openManager}>
          {t('connect')}
        </Button>
      </EmptyState>
    )
  }

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={scrollRef}
          role="tree"
          tabIndex={0}
          aria-label={t('treeLabel')}
          aria-activedescendant={selectedNode ? domIdOf(selectedNode.id) : undefined}
          onKeyDown={onKeyDown}
          onContextMenu={onContextMenu}
          onPaste={onPaste}
          onDragOver={onDragOver}
          onDrop={onDrop}
          // Keyboard focus shows on the selected row (TreeRowView); on the panel only when
          // no row is selected.
          className={`group h-full overflow-x-hidden overflow-y-auto pb-2 focus-visible:outline-offset-[-2px] ${selectedNode ? 'focus-visible:outline-none' : ''} ${size.text}`}
        >
          {rows.length === 0 && filter.trim() !== '' && (
            <p role="status" className="px-4 py-2 break-words text-fg-muted">
              {t('noMatches', { filter: filter.trim() })}
            </p>
          )}
          <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]
              if (!row) return null
              const node = isNodeRow(row) ? row.node : null
              const connectionId = node?.kind === 'connection' ? node.connectionId : undefined
              return (
                <div
                  key={row.type === 'node' ? row.node.id : row.id}
                  role="none"
                  className="absolute top-0 left-0 w-full"
                  style={{ height, transform: `translateY(${item.start}px)` }}
                >
                  <TreeRowView
                    row={row}
                    domId={node ? domIdOf(node.id) : ''}
                    selected={node !== null && node.id === selectedId}
                    connection={connectionId ? connectionsById.get(connectionId) : undefined}
                    connectionState={connectionId ? dotState(statuses[connectionId]) : undefined}
                    onToggle={onToggle}
                    onSelect={select}
                    onActivate={openCollection}
                    onRetry={onRetry}
                  />
                </div>
              )
            })}
          </div>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        {menuNode && <TreeContextMenu node={menuNode} onRefresh={refresh} />}
      </ContextMenu.Portal>
      <DatabaseAdminDialogs />
    </ContextMenu.Root>
  )
}

function TreeContextMenu({
  node,
  onRefresh
}: {
  node: TreeNode
  onRefresh: (node: TreeNode) => void
}): React.JSX.Element {
  const { t } = useTranslation('explorer')
  return (
    <ContextMenu.Content className={MENU_CONTENT}>
      {node.kind === 'collection' && (
        <ContextMenu.Item className={MENU_ITEM} onSelect={() => openCollection(node)}>
          {t('menu.open')}
        </ContextMenu.Item>
      )}
      {node.kind === 'bucket' && (
        <ContextMenu.Item className={MENU_ITEM} onSelect={() => openCollection(node)}>
          {t('gridfs:menu.open')}
        </ContextMenu.Item>
      )}
      {node.kind === 'collection' && (
        <ContextMenu.Item
          className={MENU_ITEM}
          onSelect={() => useTabsStore.getState().openAggregationTab(node.ref)}
        >
          {t('aggregation:menu.open')}
        </ContextMenu.Item>
      )}
      {node.kind === 'collection' && (
        <ContextMenu.Item className={MENU_ITEM} onSelect={() => void pasteFromClipboard(node.ref)}>
          {t('paste:menu.paste')}
        </ContextMenu.Item>
      )}
      <OpenShellMenuItem node={node} />
      <ServerStatusMenuItems node={node} />
      {hasIndexes(node) && 'ref' in node && (
        <ContextMenu.Item
          className={MENU_ITEM}
          onSelect={() => useTabsStore.getState().openIndexesTab(node.ref)}
        >
          {t('indexes:menu.manage')}
        </ContextMenu.Item>
      )}
      <InsightsMenuItems node={node} />
      <UsersMenuItem node={node} />
      <ContextMenu.Item className={MENU_ITEM} onSelect={() => onRefresh(node)}>
        {t('menu.refresh')}
      </ContextMenu.Item>
      <ShowHistoryMenuItem node={node} />
      {node.name !== '' && (
        <ContextMenu.Item
          className={MENU_ITEM}
          onSelect={() => void copyText(node.name).catch(() => undefined)}
        >
          {t('menu.copyName')}
        </ContextMenu.Item>
      )}
      <ImportExportMenuItems node={node} />
      <BulkTreeMenuItems node={node} />
      <DatabaseAdminMenuItems node={node} />
      {node.kind === 'connection' && (
        <>
          <ContextMenu.Separator className={MENU_SEPARATOR} />
          <ContextMenu.Item
            className={MENU_ITEM}
            onSelect={() => void useConnectionsStore.getState().disconnect(node.connectionId)}
          >
            {t('menu.disconnect')}
          </ContextMenu.Item>
        </>
      )}
    </ContextMenu.Content>
  )
}
