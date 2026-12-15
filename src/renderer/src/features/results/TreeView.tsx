import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import { editableTypeOf, isContainer } from '@shared/documents/typed-values'
import { copyDocuments, copyValue } from '../documents/copy'
import { InlineValueEditor } from '../documents/InlineValueEditor'
import { isMarked } from '../documents/pending-changes'
import { modifiersOf } from '../documents/selection'
import { CopyContextMenu, type CopyTarget, type EditTargetActions } from './CopyContextMenu'
import { fromField, isCtrl, type DocumentViewHandlers } from './document-view'
import { AlertIcon, ExpandBoxIcon } from './icons'
import {
  flattenTree,
  isTreeKey,
  navigateTree,
  toggleExpanded,
  type TreeNavState,
  type TreeRoot,
  type TreeRow
} from './tree-model'
import { typeName, useContainerSummary, ValueText } from './value-display'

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
  /** Roots are documents of a page: selection, inline editing, document copies. */
  documents?: DocumentViewHandlers
}

const ROW_HEIGHT = 28
const INDENT = 18
const GRID = 'grid grid-cols-[minmax(12rem,2fr)_minmax(10rem,3fr)_minmax(6.5rem,9rem)]'

/**
 * Key / Value / Type tree of documents (mockup 01). Virtualised: only the visible rows are
 * rendered, so thousands of documents with nested fields stay smooth. Keyboard: ↑ ↓ move,
 * ← → collapse/expand, Home/End, Ctrl+C copies the selected documents (or the focused
 * value), Ctrl+A selects every document, F2 edits the focused value.
 */
export function TreeView({
  roots,
  ariaLabel,
  state,
  onStateChange,
  initialExpanded,
  documents
}: TreeViewProps): React.JSX.Element {
  const { t } = useTranslation('results')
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
  const [menuRow, setMenuRow] = useState<TreeRow | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  // Another page or query: stop editing.
  const [shownRoots, setShownRoots] = useState(roots)
  if (shownRoots !== roots) {
    setShownRoots(roots)
    setEditingId(null)
  }
  const idPrefix = useId()
  const domId = (rowId: string): string => `${idPrefix}-${encodeURIComponent(rowId)}`
  const editable = documents?.editable === true

  const toggle = (row: TreeRow): void => {
    setState({ selectedId: row.id, expanded: toggleExpanded(current.expanded, row.id) })
  }

  /** Inline edit of a field's value; containers and odd types open the editor. */
  const startEdit = (row: TreeRow): void => {
    if (!documents || !editable || row.isRoot) return
    const type = editableTypeOf(row.value)
    if (type === null || isContainer(type)) documents.onOpenDocument(row.rootIndex)
    else setEditingId(row.id)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (fromField(event)) return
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
    const focused = rows.find((candidate) => candidate.id === current.selectedId)
    if (event.key === 'F2' && focused) {
      event.preventDefault()
      startEdit(focused)
    } else if (isCtrl(event) && event.key.toLowerCase() === 'a' && documents) {
      event.preventDefault()
      documents.onSelectAll()
    } else if (isCtrl(event) && event.key.toLowerCase() === 'c') {
      const first = documents ? [...documents.selected][0] : undefined
      if (documents && first !== undefined) {
        event.preventDefault()
        copyDocuments(documents.documentsForCopy(first))
      } else if (focused) {
        event.preventDefault()
        copyValue(focused.value)
      }
    }
  }

  const menuTarget: CopyTarget | null = menuRow
    ? {
        value: menuRow.value,
        document: roots[menuRow.rootIndex]?.value,
        key: menuRow.isRoot ? null : menuRow.key,
        path: menuRow.path,
        rootIndex: menuRow.rootIndex
      }
    : null
  const menuEdit: EditTargetActions | null =
    documents && editable && menuRow && !menuRow.isRoot
      ? {
          edit: () => startEdit(menuRow),
          remove:
            menuRow.depth === 1 && menuRow.key === '_id'
              ? undefined
              : () => documents.onRemoveField(menuRow.rootIndex, menuRow.path),
          addAfter: () => documents.onAddFieldAfter(menuRow.rootIndex, menuRow.path)
        }
      : null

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
      <CopyContextMenu
        target={menuTarget}
        documentsFor={
          documents ? (target) => documents.documentsForCopy(target.rootIndex) : undefined
        }
        edit={menuEdit}
      >
        <div
          ref={scrollRef}
          role="tree"
          aria-label={ariaLabel}
          aria-multiselectable={documents ? true : undefined}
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
              const focused = row.id === current.selectedId
              const documentSelected =
                documents !== undefined && row.isRoot && documents.selected.has(row.rootIndex)
              return (
                <TreeRowItem
                  key={row.id}
                  id={domId(row.id)}
                  row={row}
                  top={item.start}
                  expanded={row.expandable && current.expanded.has(row.id)}
                  focused={focused}
                  selected={documents ? documentSelected : focused}
                  outlined={documents !== undefined && focused && !documentSelected}
                  marked={isMarked(documents?.markers(row.rootIndex), row.path)}
                  error={row.isRoot ? (documents?.rootError(row.rootIndex) ?? null) : null}
                  editing={editingId === row.id}
                  onToggle={() => toggle(row)}
                  onClick={(event) => {
                    setState({ ...current, selectedId: row.id })
                    documents?.onSelect(row.rootIndex, modifiersOf(event))
                  }}
                  onDoubleClick={() => {
                    if (row.isRoot && documents) documents.onOpenDocument(row.rootIndex)
                    else if (row.expandable) toggle(row)
                  }}
                  onValueDoubleClick={editable && !row.isRoot ? () => startEdit(row) : undefined}
                  onContextMenu={() => {
                    setMenuRow(row)
                    setState({ ...current, selectedId: row.id })
                    if (documents && !documents.selected.has(row.rootIndex)) {
                      documents.onSelect(row.rootIndex, {})
                    }
                  }}
                  onConfirmEdit={(value) => {
                    setEditingId(null)
                    documents?.onEditValue(row.rootIndex, row.path, value)
                    scrollRef.current?.focus()
                  }}
                  onCancelEdit={() => {
                    setEditingId(null)
                    scrollRef.current?.focus()
                  }}
                />
              )
            })}
          </div>
        </div>
      </CopyContextMenu>
    </div>
  )
}

interface TreeRowItemProps {
  id: string
  row: TreeRow
  top: number
  expanded: boolean
  focused: boolean
  /** Highlighted (selected document, or the focused row in a plain tree). */
  selected: boolean
  /** Focus ring on a row that is not highlighted. */
  outlined: boolean
  /** Has pending changes (amber bar). */
  marked: boolean
  /** Translated commit error of the document (root rows only). */
  error: string | null
  editing: boolean
  onToggle: () => void
  onClick: (event: React.MouseEvent) => void
  onDoubleClick: () => void
  onValueDoubleClick?: () => void
  onContextMenu: () => void
  onConfirmEdit: (value: unknown) => void
  onCancelEdit: () => void
}

function TreeRowItem({
  id,
  row,
  top,
  expanded,
  focused,
  selected,
  outlined,
  marked,
  error,
  editing,
  onToggle,
  onClick,
  onDoubleClick,
  onValueDoubleClick,
  onContextMenu,
  onConfirmEdit,
  onCancelEdit
}: TreeRowItemProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const summary = useContainerSummary()
  const editType = editing ? editableTypeOf(row.value) : null
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={row.depth + 1}
      aria-expanded={row.expandable ? expanded : undefined}
      aria-selected={selected}
      aria-current={focused ? true : undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      style={{ height: ROW_HEIGHT, transform: `translateY(${top}px)` }}
      className={`${GRID} absolute top-0 left-0 w-full items-center border-b border-border/60 px-2 ${
        selected ? 'bg-accent-subtle' : 'hover:bg-hover'
      } ${outlined ? 'outline outline-1 -outline-offset-1 outline-accent' : ''}`}
    >
      {marked && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-warning" />}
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
              onToggle()
            }}
            onDoubleClick={(event) => event.stopPropagation()}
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
      <div
        className="flex min-w-0 items-center gap-1.5 pr-2 select-text"
        onDoubleClick={
          onValueDoubleClick
            ? (event) => {
                event.stopPropagation()
                onValueDoubleClick()
              }
            : undefined
        }
      >
        {editType ? (
          <InlineValueEditor
            value={row.value}
            type={editType}
            fieldKey={row.key}
            onConfirm={onConfirmEdit}
            onCancel={onCancelEdit}
          />
        ) : error ? (
          <span className="flex min-w-0 items-center gap-1 text-danger" title={error}>
            <AlertIcon className="shrink-0" />
            <span className="truncate">{error}</span>
          </span>
        ) : (
          <ValueText
            value={row.value}
            type={row.type}
            format="shell"
            summary={summary}
            className={marked && !row.expandable ? 'underline decoration-warning' : ''}
          />
        )}
      </div>
      <div className="truncate text-fg-muted">{typeName(row.type)}</div>
    </div>
  )
}
