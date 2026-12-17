import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { AnalyzedField } from '@shared/types/schema-analysis'
import { cx } from '@renderer/components/ui/cx'
import { useFormat } from '@renderer/lib/i18n'
import { ExpanderIcon } from '../../../app/icons'
import { share, type FieldRow } from './schema-model'

const ROW_HEIGHT = 30
const INDENT = 16
/** Type badges shown per row; the rest are counted. */
const ROW_TYPES = 3
export const FIELD_GRID = 'grid grid-cols-[minmax(9rem,1fr)_6.5rem_minmax(7rem,1.2fr)] gap-x-3'

interface FieldTreeProps {
  rows: FieldRow[]
  sampled: number
  selectedPath: string | null
  onSelect: (path: string) => void
  onToggle: (path: string, expand: boolean) => void
}

function TypeChips({ field }: { field: AnalyzedField }): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatNumber } = useFormat()
  const shown = field.types.slice(0, ROW_TYPES)
  const rest = field.types.length - shown.length
  return (
    <span className="flex min-w-0 items-center gap-1 overflow-hidden">
      {shown.map((type) => {
        const label = t('schema.tree.typeShare', {
          type: type.type,
          share: formatNumber(share(type.count, field.values), {
            style: 'percent',
            maximumFractionDigits: 0
          })
        })
        return (
          <span
            key={type.type}
            title={label}
            className="inline-flex h-badge shrink-0 items-center gap-1 rounded-chip bg-surface-muted px-1.5 font-mono text-ui-xs text-fg ring-1 ring-border ring-inset"
          >
            {type.type}
            <span className="text-fg-muted">
              {formatNumber(share(type.count, field.values), {
                style: 'percent',
                maximumFractionDigits: 0
              })}
            </span>
          </span>
        )
      })}
      {rest > 0 && <span className="shrink-0 text-ui-xs text-fg-muted">+{formatNumber(rest)}</span>}
    </span>
  )
}

function Presence({ count, sampled }: { count: number; sampled: number }): React.JSX.Element {
  const { formatNumber } = useFormat()
  const part = share(count, sampled)
  return (
    <span className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-surface-muted ring-1 ring-border ring-inset"
      >
        <span className="block h-full rounded-full bg-accent" style={{ width: `${part * 100}%` }} />
      </span>
      <span className="text-ui-sm text-fg-muted tabular-nums">
        {formatNumber(part, { style: 'percent', maximumFractionDigits: part < 0.995 ? 1 : 0 })}
      </span>
    </span>
  )
}

/**
 * The analysed fields as a tree (role=tree, one tab stop): arrows move the selection, Right /
 * Left expand / collapse (or go to the first child / the parent), Home / End jump. Virtualised:
 * wide collections stay fast.
 */
export function FieldTree({
  rows,
  sampled,
  selectedPath,
  onSelect,
  onToggle
}: FieldTreeProps): React.JSX.Element {
  const { t } = useTranslation('insights')
  const scroller = useRef<HTMLDivElement>(null)
  const baseId = useId()
  const rowId = (index: number): string => `${baseId}-row-${index}`
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12
  })
  const selectedIndex = rows.findIndex((row) => row.node.field.path === selectedPath)

  useEffect(() => {
    if (selectedIndex >= 0) virtualizer.scrollToIndex(selectedIndex, { align: 'auto' })
  }, [selectedIndex, virtualizer])

  const select = (index: number): void => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))]
    if (row) onSelect(row.node.field.path)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const current = rows[selectedIndex]
    switch (event.key) {
      case 'ArrowDown':
        select(selectedIndex + 1)
        break
      case 'ArrowUp':
        select(selectedIndex < 0 ? 0 : selectedIndex - 1)
        break
      case 'Home':
        select(0)
        break
      case 'End':
        select(rows.length - 1)
        break
      case 'ArrowRight':
        if (!current) select(0)
        else if (current.node.children.length > 0 && !current.expanded) {
          onToggle(current.node.field.path, true)
        } else if (current.expanded) select(selectedIndex + 1)
        break
      case 'ArrowLeft': {
        if (!current) break
        if (current.expanded) {
          onToggle(current.node.field.path, false)
          break
        }
        const depth = current.node.depth
        for (let i = selectedIndex - 1; i >= 0; i--) {
          if ((rows[i]?.node.depth ?? 0) < depth) {
            select(i)
            break
          }
        }
        break
      }
      case 'Enter':
      case ' ':
        if (current && current.node.children.length > 0) {
          onToggle(current.node.field.path, !current.expanded)
        }
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-border">
      <div
        aria-hidden="true"
        className={cx(
          FIELD_GRID,
          'shrink-0 border-b border-border bg-surface-muted px-3 py-2 text-ui-sm font-semibold text-fg-muted'
        )}
      >
        <span>{t('schema.tree.field')}</span>
        <span>{t('schema.tree.presence')}</span>
        <span>{t('schema.tree.types')}</span>
      </div>
      <div
        ref={scroller}
        role="tree"
        tabIndex={0}
        aria-label={t('schema.tree.label')}
        aria-activedescendant={selectedIndex >= 0 ? rowId(selectedIndex) : undefined}
        onKeyDown={onKeyDown}
        className="group min-h-0 flex-1 overflow-auto outline-none"
      >
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]
            if (!row) return null
            const { node, expanded } = row
            const path = node.field.path
            const selected = path === selectedPath
            const expandable = node.children.length > 0
            return (
              <div
                key={path}
                id={rowId(item.index)}
                role="treeitem"
                aria-level={node.depth + 1}
                aria-selected={selected}
                aria-expanded={expandable ? expanded : undefined}
                onClick={() => onSelect(path)}
                onDoubleClick={() => expandable && onToggle(path, !expanded)}
                style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
                className={cx(
                  FIELD_GRID,
                  'absolute top-0 left-0 w-full cursor-default items-center px-3 select-none',
                  selected
                    ? 'bg-accent-subtle group-focus-visible:inset-ring-2 group-focus-visible:inset-ring-focus'
                    : 'hover:bg-hover'
                )}
              >
                <span
                  className="flex min-w-0 items-center gap-1.5"
                  style={{ paddingLeft: node.depth * INDENT }}
                >
                  {expandable ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={t(expanded ? 'schema.tree.collapse' : 'schema.tree.expand', {
                        field: path
                      })}
                      onClick={(event) => {
                        event.stopPropagation()
                        onSelect(path)
                        onToggle(path, !expanded)
                      }}
                      className="flex size-4 shrink-0 items-center justify-center text-fg-muted hover:text-fg"
                    >
                      <ExpanderIcon expanded={expanded} />
                    </button>
                  ) : (
                    <span aria-hidden="true" className="size-4 shrink-0" />
                  )}
                  <span title={path} className="min-w-0 truncate font-mono text-ui-sm">
                    {node.name}
                  </span>
                </span>
                <Presence count={node.field.count} sampled={sampled} />
                <TypeChips field={node.field} />
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
