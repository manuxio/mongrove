import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM } from '@renderer/components/ui/menu'
import type { TreeNode } from '../explorer/tree-model'
import type { HistoryContext } from './history-model'
import { defaultScope } from './history-model'
import { useHistoryStore } from './history-store'

/** History context of a tree node: connection, database or collection (null for others). */
export function historyContextOf(node: TreeNode): HistoryContext | null {
  switch (node.kind) {
    case 'connection':
      return { connectionId: node.connectionId, database: null, collection: null }
    case 'database':
      return { connectionId: node.connectionId, database: node.database, collection: null }
    case 'collection':
    case 'history':
      return { ...node.ref }
    default:
      return null
  }
}

/** Opens the history panel on a tree node (Collection history node, "Show history"). */
export function showNodeHistory(node: TreeNode): void {
  const context = historyContextOf(node)
  if (context) useHistoryStore.getState().openPanel({ context, scope: defaultScope(context) })
}

/** "Show history" in the tree's context menu (connections, databases, collections). */
export function ShowHistoryMenuItem({ node }: { node: TreeNode }): React.JSX.Element | null {
  const { t } = useTranslation('history')
  if (historyContextOf(node) === null || node.kind === 'history') return null
  return (
    <ContextMenu.Item className={MENU_ITEM} onSelect={() => showNodeHistory(node)}>
      {t('tree.showHistory')}
    </ContextMenu.Item>
  )
}
