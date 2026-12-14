import { memo, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectionState, SavedConnection } from '@shared/types/connection'
import { connectionLabelParts } from '@shared/connections/label'
import { ExpanderIcon } from '../../app/icons'
import { useFormat } from '../../lib/i18n'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useConnectionTag } from '../connections/useConnectionTag'
import { useErrorText } from './errors'
import { formatIndexKey, indexBadges } from './index-format'
import type { TreeNode, TreeRow } from './tree-model'

/** Font size class and row height (px) for each tree text size (aA button). */
export const TREE_SIZES = [
  { text: 'text-[0.75rem]', height: 24 },
  { text: 'text-[0.8125rem]', height: 28 },
  { text: 'text-[0.9375rem]', height: 32 }
] as const

const INDENT = 14
const PADDING = 8

const STATE_DOT: Record<ConnectionState, string> = {
  connected: 'bg-success',
  connecting: 'bg-warning animate-pulse',
  error: 'bg-danger',
  disconnected: 'bg-fg-muted'
}

export interface TreeRowViewProps {
  row: TreeRow
  domId: string
  selected: boolean
  connection: SavedConnection | undefined
  connectionState: ConnectionState | undefined
  onToggle: (id: string, expand: boolean) => void
  onSelect: (id: string) => void
  onActivate: (node: TreeNode) => void
  onRetry: (key: string) => void
}

/** One visible row of the side tree: a node, or a loading / error line under a node. */
export const TreeRowView = memo(function TreeRowView(props: TreeRowViewProps): React.JSX.Element {
  const { row } = props
  if (row.type === 'status') return <StatusRow row={row} onRetry={props.onRetry} />
  return <NodeRow {...props} row={row} />
})

function StatusRow({
  row,
  onRetry
}: {
  row: Extract<TreeRow, { type: 'status' }>
  onRetry: (key: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('explorer')
  const errorText = useErrorText()
  const indent = PADDING + row.depth * INDENT + 20
  if (row.load.state === 'loading') {
    return (
      <div
        role="none"
        className="flex h-full items-center text-fg-muted"
        style={{ paddingLeft: indent }}
      >
        <span role="status">{t('loading')}</span>
      </div>
    )
  }
  const message = errorText(row.load)
  return (
    <div
      role="none"
      className="flex h-full w-max min-w-full items-center gap-2 pr-2 whitespace-nowrap text-danger"
      style={{ paddingLeft: indent }}
    >
      <span role="alert">{t('loadError', { error: message })}</span>
      <button
        type="button"
        tabIndex={-1}
        onClick={() => onRetry(row.loadKey)}
        className="rounded px-1.5 text-fg underline hover:bg-hover"
      >
        {t('retry')}
      </button>
    </div>
  )
}

function NodeRow({
  row,
  domId,
  selected,
  connection,
  connectionState,
  onToggle,
  onSelect,
  onActivate
}: TreeRowViewProps & { row: Extract<TreeRow, { type: 'node' }> }): React.JSX.Element {
  const { t } = useTranslation('explorer')
  const { node, depth, expanded, expandable } = row
  const disabled = node.kind === 'history'

  const onClick = (e: MouseEvent): void => {
    onSelect(node.id)
    if ((e.target as Element).closest('[data-expander]') && expandable) {
      onToggle(node.id, !expanded)
    }
  }

  // A double-click toggles or opens the node: never let it start a text selection.
  const onMouseDown = (e: MouseEvent): void => {
    if (e.detail > 1) e.preventDefault()
  }

  const onDoubleClick = (e: MouseEvent): void => {
    if ((e.target as Element).closest('[data-expander]')) return
    if (node.kind === 'collection') onActivate(node)
    else if (expandable) onToggle(node.id, !expanded)
  }

  return (
    <div
      id={domId}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={expandable ? expanded : undefined}
      aria-disabled={disabled || undefined}
      title={disabled ? t('historyLater') : undefined}
      data-node-id={node.id}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      style={{ paddingLeft: PADDING + depth * INDENT }}
      className={`flex h-full w-max min-w-full cursor-default items-center gap-1.5 pr-3 whitespace-nowrap select-none ${
        selected ? 'bg-accent-subtle text-accent-text' : 'hover:bg-hover'
      } ${disabled ? 'text-fg-muted' : ''}`}
    >
      {expandable ? (
        <span
          data-expander
          aria-hidden="true"
          title={expanded ? t('collapse') : t('expand')}
          className="flex size-4 shrink-0 items-center justify-center text-fg-muted hover:text-fg"
        >
          <ExpanderIcon expanded={expanded} />
        </span>
      ) : (
        <span aria-hidden="true" className="size-4 shrink-0" />
      )}
      <NodeLabel node={node} connection={connection} connectionState={connectionState} />
    </div>
  )
}

function Count({ value }: { value: number | undefined }): React.JSX.Element | null {
  const { formatNumber } = useFormat()
  if (value === undefined) return null
  return <span className="ml-auto pl-3 text-fg-muted tabular-nums">{formatNumber(value)}</span>
}

function NodeLabel({
  node,
  connection,
  connectionState
}: {
  node: TreeNode
  connection: SavedConnection | undefined
  connectionState: ConnectionState | undefined
}): React.JSX.Element {
  const { t } = useTranslation('explorer')
  const tagOf = useConnectionTag()

  switch (node.kind) {
    case 'connection': {
      const parts = connection ? connectionLabelParts(connection.config) : null
      const state = connectionState ?? 'disconnected'
      return (
        <>
          <span
            role="img"
            aria-label={t(`state.${state}`)}
            title={t(`state.${state}`)}
            className={`size-2 shrink-0 rounded-full ${STATE_DOT[state]}`}
          />
          {/* Badge before the name so it stays visible in a narrow sidebar. */}
          {connection && (
            <EnvironmentBadge environment={connection.config.appearance.environment} />
          )}
          <span className="font-semibold">{node.name}</span>
          {parts?.address && (
            <span className="font-mono text-[0.92em] text-fg-muted">{parts.address}</span>
          )}
          {connection && (
            <span className="rounded border border-border px-1 text-[0.85em] text-fg-muted">
              {tagOf(connection.config)}
            </span>
          )}
        </>
      )
    }
    case 'database':
      return <span>{node.name}</span>
    case 'group':
      return (
        <>
          <span>{t(`groups.${node.group}`)}</span>
          <Count value={node.count} />
        </>
      )
    case 'collection':
      return (
        <>
          <span>{node.name}</span>
          {node.collectionType !== 'collection' && (
            <span className="text-[0.85em] text-fg-muted italic">
              {t(`collectionType.${node.collectionType}`)}
            </span>
          )}
        </>
      )
    case 'bucket':
      return <span>{node.name}</span>
    case 'indexes':
      return (
        <>
          <span>{t('indexes')}</span>
          <Count value={node.count} />
        </>
      )
    case 'index':
      return (
        <>
          <span>{node.name}</span>
          <span className="font-mono text-[0.9em] text-fg-muted">
            {formatIndexKey(node.index.key)}
          </span>
          {indexBadges(node.index).map((badge) => (
            <span
              key={badge.key}
              className="rounded bg-surface-muted px-1 text-[0.85em] text-fg-muted"
            >
              {badge.key === 'ttl'
                ? t('index.ttl', { seconds: badge.seconds })
                : t(`index.${badge.key}`)}
            </span>
          ))}
        </>
      )
    case 'history':
      return <span>{t('history')}</span>
  }
}
