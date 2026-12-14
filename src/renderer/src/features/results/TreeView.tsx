import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import { CopyContextMenu, type CopyTarget } from './CopyContextMenu'
import { ExpandBoxIcon } from './icons'
import {
  flattenTree,
  isTreeKey,
  navigateTree,
  toggleExpanded,
  type TreeNavState,
  type TreeRoot,
  type TreeRow
} from './tree-model'
import { copyText, shellText, typeName, useContainerSummary, ValueText } from './value-display'

export interface TreeViewState {
  expanded: ReadonlySet<string>
  selectedId: string | null
}

interface TreeViewProps {
  roots: readonly TreeRoot[]
  /** Accessible name of the tree (already translated). */
  ariaLabel: string
  /** Controlled state (kept per tab by the caller); uncontrolled when absent. */
  state?: TreeViewState
  onStateChange?: (state: TreeViewState) => void
  /** Initial state when uncontrolled. */
  initialExpanded?: ReadonlySet<string>
}

const ROW_HEIGHT = 28
const INDENT = 18
const GRID = 'grid grid-cols-[minmax(12rem,2fr)_minmax(10rem,3fr)_minmax(6.5rem,9rem)]'

/**
 * Key / Value / Type tree of documents (mockup 01). Virtualised: only the visible rows are
 * rendered, so thousands of documents with nested fields stay smooth. Keyboard: ↑ ↓ move,
 * ← → collapse/expand, Home/End, Ctrl+C copies the selected value.
 */
export function TreeView({
  roots,
  ariaLabel,
  state,
  onStateChange,
  initialExpanded
}: TreeViewProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const summary = useContainerSummary()
  const [localState, setLocalState] = useState<TreeViewState>(() => ({
    expanded: initialExpanded ?? new Set(),
    selectedId: null
  }))
  const current = state ?? localState
  const setState = useCallback(
    (next: TreeViewState) => {
      if (onStateChange) onStateChange(next)
      else setLocalState(next)
    },
    [onStateChange]
  )

  const rows = useMemo(() => flattenTree(roots, current.expanded), [roots, current.expanded])
  const scrollRef = useRef<HTMLDivElement>(null)
  // The virtualizer is used as documented; this app does not run the React Compiler.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 12
  })
  const [menuTarget, setMenuTarget] = useState<CopyTarget | null>(null)
  const idPrefix = useId()
  const domId = (rowId: string): string => `${idPrefix}-${encodeURIComponent(rowId)}`

  const targetOf = (row: TreeRow): CopyTarget => ({
    value: row.value,
    document: roots[row.rootIndex]?.value,
    key: row.isRoot ? null : row.key
  })

  const toggle = (row: TreeRow): void => {
    setState({ selectedId: row.id, expanded: toggleExpanded(current.expanded, row.id) })
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (isTreeKey(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      const next: TreeNavState = navigateTree(rows, current, event.key)
      if (next === current) return
      setState(next)
      if (next.selectedId !== current.selectedId && next.selectedId !== null) {
        const index = rows.findIndex((row) => row.id === next.selectedId)
        if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' })
      }
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
      const row = rows.find((candidate) => candidate.id === current.selectedId)
      if (row) {
        event.preventDefault()
        copyText(shellText(row.value))
      }
    }
  }

  const selectedVisible = rows.some((row) => row.id === current.selectedId)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className={`${GRID} shrink-0 border-b border-border bg-panel px-2 text-ui-sm font-semibold tracking-wide text-fg-muted uppercase`}
        aria-hidden="true"
      >
        <div className="truncate py-1.5">{t('tree.key')}</div>
        <div className="truncate py-1.5">{t('tree.value')}</div>
        <div className="truncate py-1.5">{t('tree.type')}</div>
      </div>
      <CopyContextMenu target={menuTarget}>
        <div
          ref={scrollRef}
          role="tree"
          aria-label={ariaLabel}
          aria-activedescendant={
            selectedVisible && current.selectedId ? domId(current.selectedId) : undefined
          }
          tabIndex={0}
          onKeyDown={onKeyDown}
          className="relative min-h-0 flex-1 overflow-auto focus-visible:outline-offset-[-2px]"
        >
          <div style={{ height: virtualizer.getTotalSize() }} className="relative w-full">
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]
              if (!row) return null
              const expanded = row.expandable && current.expanded.has(row.id)
              const selected = row.id === current.selectedId
              return (
                <div
                  key={row.id}
                  id={domId(row.id)}
                  role="treeitem"
                  aria-level={row.depth + 1}
                  aria-expanded={row.expandable ? expanded : undefined}
                  aria-selected={selected}
                  onClick={() => setState({ ...current, selectedId: row.id })}
                  onDoubleClick={() => row.expandable && toggle(row)}
                  onContextMenu={() => {
                    setMenuTarget(targetOf(row))
                    setState({ ...current, selectedId: row.id })
                  }}
                  style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
                  className={`${GRID} absolute top-0 left-0 w-full items-center border-b border-border/60 px-2 ${
                    selected ? 'bg-accent-subtle' : 'hover:bg-hover'
                  }`}
                >
                  <div
                    className="flex min-w-0 items-center gap-1.5"
                    style={{ paddingLeft: row.depth * INDENT }}
                  >
                    {row.expandable ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={expanded ? t('tree.collapse') : t('tree.expand')}
                        onClick={(event) => {
                          event.stopPropagation()
                          toggle(row)
                        }}
                        className="inline-flex shrink-0 text-fg-muted hover:text-fg"
                      >
                        <ExpandBoxIcon expanded={expanded} />
                      </button>
                    ) : (
                      <span className="inline-block w-[1em] shrink-0" aria-hidden="true" />
                    )}
                    <span
                      className={`truncate font-mono select-text ${
                        row.isRoot ? 'text-fg' : row.isIndex ? 'text-fg-muted' : 'text-accent-text'
                      }`}
                    >
                      {row.key}
                    </span>
                  </div>
                  <div className="flex min-w-0 pr-2 select-text">
                    <ValueText value={row.value} type={row.type} format="shell" summary={summary} />
                  </div>
                  <div className="truncate text-fg-muted">{typeName(row.type)}</div>
                </div>
              )
            })}
          </div>
        </div>
      </CopyContextMenu>
    </div>
  )
}
