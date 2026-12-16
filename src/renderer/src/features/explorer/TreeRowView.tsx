import { memo, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { connectionLabelParts } from '@shared/connections/label'
import { ExpanderIcon } from '../../app/icons'
import { Badge, StatusDot, type StatusDotState } from '../../components/ui/Badge'
import { useFormat } from '../../lib/i18n'
import { AccessBadge } from '../access/AccessBadge'
import { useAccessContext } from '../access/hooks'
import { accessBadgeLevel } from '../access/permissions'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useConnectionTag } from '../connections/useConnectionTag'
import { useErrorText } from './errors'
import { formatIndexKey, indexBadges } from './index-format'
import type { TreeNode, TreeRow } from './tree-model'

/** Font size class and row height (px) for each tree text size (aA button). */
export const TREE_SIZES = [
  { text: 'text-ui-sm', height: 24 },
  { text: 'text-ui', height: 28 },
  { text: 'text-ui-lg', height: 32 }
] as const

const INDENT = 14
const PADDING = 8

export interface TreeRowViewProps {
  row: TreeRow
  domId: string
  selected: boolean
  connection: SavedConnection | undefined
  /** `lost`: connected, but no server answers (features/error-states.md). */
  connectionState: StatusDotState | undefined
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
      className="flex h-full w-full items-center gap-2 overflow-hidden pr-2 whitespace-nowrap text-danger"
      style={{ paddingLeft: indent }}
    >
      <span role="alert" className="min-w-0 truncate">
        {t('loadError', { error: message })}
      </span>
      <button
        type="button"
        tabIndex={-1}
        onClick={() => onRetry(row.loadKey)}
        className="shrink-0 rounded-chip px-1.5 text-fg underline hover:bg-hover"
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
    if (
      node.kind === 'collection' ||
      node.kind === 'indexes' ||
      node.kind === 'index' ||
      node.kind === 'history' ||
      node.kind === 'serverStatus' ||
      node.kind === 'users' ||
      node.kind === 'bucket'
    ) {
      onActivate(node)
    } else if (expandable) onToggle(node.id, !expanded)
  }

  return (
    <div
      id={domId}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={expandable ? expanded : undefined}
      data-node-id={node.id}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      style={{ paddingLeft: PADDING + depth * INDENT }}
      className={`flex h-full w-full cursor-default items-center gap-1.5 overflow-hidden pr-3 whitespace-nowrap select-none ${
        selected
          ? 'bg-accent-subtle text-fg group-focus-visible:inset-ring-2 group-focus-visible:inset-ring-focus'
          : 'hover:bg-hover'
      }`}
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

/** A node name: truncated last, with the full text as tooltip. */
function Name({ value, className = '' }: { value: string; className?: string }): React.JSX.Element {
  return (
    <span title={value} className={`min-w-0 shrink truncate ${className}`}>
      {value}
    </span>
  )
}

/** Secondary text (address, index key), relative to the tree text size. It only takes the space left by the name and badges, so it is truncated first. */
function Detail({ value, mono = false }: { value: string; mono?: boolean }): React.JSX.Element {
  return (
    <span
      title={value}
      className={`min-w-0 flex-1 truncate text-[0.9em] text-fg-muted ${mono ? 'font-mono' : ''}`}
    >
      {value}
    </span>
  )
}

function Count({ value }: { value: number | undefined }): React.JSX.Element | null {
  const { formatNumber } = useFormat()
  if (value === undefined) return null
  return (
    <span className="ml-auto shrink-0 pl-3 text-fg-muted tabular-nums">{formatNumber(value)}</span>
  )
}

function NodeLabel({
  node,
  connection,
  connectionState
}: {
  node: TreeNode
  connection: SavedConnection | undefined
  /** `lost`: connected, but no server answers (features/error-states.md). */
  connectionState: StatusDotState | undefined
}): React.JSX.Element {
  const { t } = useTranslation('explorer')
  const tagOf = useConnectionTag()
  const access = useAccessContext()

  switch (node.kind) {
    case 'connection': {
      const parts = connection ? connectionLabelParts(connection.config) : null
      const state = connectionState ?? 'disconnected'
      return (
        <>
          <StatusDot state={state} label={t(`state.${state}`)} />
          {/* Badge before the name so it stays visible in a narrow sidebar. */}
          {connection && (
            <EnvironmentBadge environment={connection.config.appearance.environment} />
          )}
          <Name value={node.name} className="font-semibold" />
          {parts?.address && <Detail value={parts.address} mono />}
          {connection && <Badge>{tagOf(connection.config)}</Badge>}
          {connection && <AccessBadge level={accessBadgeLevel(access, connection)} />}
        </>
      )
    }
    case 'database':
      return <Name value={node.name} />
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
          <Name value={node.name} />
          {node.collectionType !== 'collection' && (
            <span className="shrink-0 text-[0.9em] text-fg-muted italic">
              {t(`collectionType.${node.collectionType}`)}
            </span>
          )}
        </>
      )
    case 'bucket':
      return <Name value={node.name} />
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
          <Name value={node.name} />
          <Detail value={formatIndexKey(node.index.key)} mono />
          {indexBadges(node.index).map((badge) => (
            <Badge key={badge.key}>
              {badge.key === 'ttl'
                ? t('index.ttl', { seconds: badge.seconds })
                : t(`index.${badge.key}`)}
            </Badge>
          ))}
        </>
      )
    case 'history':
      return <span>{t('history')}</span>
    case 'serverStatus':
      return <span>{t('serverStatus:treeNode')}</span>
    case 'users':
      return <span>{t('users:treeNode')}</span>
  }
}
