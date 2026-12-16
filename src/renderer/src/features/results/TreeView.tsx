import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import { editableTypeOf, isContainer } from '@shared/documents/typed-values'
import { copyDocuments, copyValue } from '../documents/copy'
import { keyProblem } from '../documents/editor/editor-model'
import type { EndHow } from '../documents/inline-edit'
import { isMarked } from '../documents/pending-changes'
import { renameBlock } from '../documents/rename'
import { modifiersOf } from '../documents/selection'
import {
  CopyContextMenu,
  type CopyTarget,
  type DeleteTargetAction,
  type EditTargetActions
} from './CopyContextMenu'
import { fromField, isCtrl, type DocumentViewHandlers } from './document-view'
import {
  inlineEditable,
  isEditNavigation,
  sameRootLabels,
  treeKeyTarget,
  treeValueTarget,
  type TreeEditTarget
} from './edit-navigation'
import {
  flattenTree,
  isTreeKey,
  navigateTree,
  toggleExpanded,
  type TreeNavState,
  type TreeRoot,
  type TreeRow
} from './tree-model'
import { ROW_HEIGHT, TREE_GRID, TreeRowItem } from './TreeRowItem'
import { useRowHeight } from '../../app/density'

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

/**
 * Key / Value / Type tree of documents (mockup 01). Virtualised: only the visible rows are
 * rendered, so thousands of documents with nested fields stay smooth. Keyboard: ↑ ↓ move,
 * ← → collapse/expand, Home/End, Ctrl+C copies the selected documents (or the focused
 * value), Ctrl+A selects every document, F2 edits the focused value. Double-click on a
 * value or a key edits it in place; while editing, Tab / Shift+Tab move to the next /
 * previous value of the document and ↓ / ↑ to the next / previous value or key.
 */
export function TreeView({
  roots,
  ariaLabel,
  state,
  onStateChange,
  initialExpanded,
  documents
}: TreeViewProps): React.JSX.Element {
  const { t } = useTranslation(['results', 'documents'])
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
  const rowHeight = useRowHeight(ROW_HEIGHT)
  // The virtualizer is used as documented; this app does not run the React Compiler.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 12
  })
  // Another density: the rows already measured change height.
  useEffect(() => virtualizer.measure(), [rowHeight, virtualizer])
  const [menuRow, setMenuRow] = useState<TreeRow | null>(null)
  const [editing, setEditing] = useState<TreeEditTarget>(null)
  // Another page or query: stop editing. An applied edit changes the roots too (the pending
  // value is shown) but not their labels, and the edit that follows a Tab goes on.
  const [shownRoots, setShownRoots] = useState(roots)
  if (shownRoots !== roots) {
    setShownRoots(roots)
    if (!sameRootLabels(shownRoots, roots)) setEditing(null)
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
    else setEditing({ id: row.id, mode: 'value' })
  }

  /** Inline rename of a field (not `_id`, not array elements). */
  const startRename = (row: TreeRow): void => {
    if (!documents || !editable || renameBlock(row.path, row.isIndex) !== null) return
    setEditing({ id: row.id, mode: 'key' })
  }

  /** Leaves editing; the view takes the focus back unless the user clicked elsewhere. */
  const endEdit = (how: EndHow): void => {
    setEditing(null)
    if (how !== 'outside') scrollRef.current?.focus()
  }

  /**
   * Ends the edit of `row`: Tab, Shift+Tab, ↓ and ↑ go on to the next edit (`newKey` is the
   * applied name of a renamed field), anything else leaves editing.
   */
  const finishEdit = (row: TreeRow, how: EndHow, newKey: string | null = null): void => {
    let target: TreeEditTarget = null
    if (editing && isEditNavigation(how)) {
      if (editing.mode === 'key') {
        target = treeKeyTarget(rows, row, newKey, how, inlineEditable)
      } else {
        const id = treeValueTarget(rows, row.id, how, inlineEditable)
        target = id === null ? null : { id, mode: 'value' }
      }
    }
    if (!target) {
      endEdit(how)
      return
    }
    setEditing(target)
    const targetId = target.id
    // A renamed row keeps its position: its new id is not among the current rows yet.
    const found = rows.findIndex((candidate) => candidate.id === targetId)
    const index = found >= 0 ? found : rows.findIndex((candidate) => candidate.id === row.id)
    const next = rows[index]
    setState({ ...current, selectedId: targetId })
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' })
    if (documents && next && next.rootIndex !== row.rootIndex) {
      documents.onSelect(next.rootIndex, {})
    }
  }

  const validateKey = (row: TreeRow, key: string): string | null => {
    const problem = keyProblem(roots[row.rootIndex]?.value, row.path, key)
    return problem ? t(problem.code, problem.values ?? {}) : null
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (fromField(event)) return
    // The editor lost the focus (e.g. to a closing menu): Escape still leaves editing.
    if (event.key === 'Escape' && editing) {
      event.preventDefault()
      endEdit('key')
      return
    }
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
  const menuRename = menuRow ? renameBlock(menuRow.path, menuRow.isIndex) : null
  const menuEdit: EditTargetActions | null =
    documents && editable && menuRow && !menuRow.isRoot
      ? {
          edit: () => startEdit(menuRow),
          rename: menuRename === null ? () => startRename(menuRow) : undefined,
          renameBlocked:
            menuRename === 'id'
              ? t('documents:menu.renameId')
              : menuRename === 'arrayElement'
                ? t('documents:menu.renameElement')
                : undefined,
          remove:
            menuRow.depth === 1 && menuRow.key === '_id'
              ? undefined
              : () => documents.onRemoveField(menuRow.rootIndex, menuRow.path),
          addAfter: () => documents.onAddFieldAfter(menuRow.rootIndex, menuRow.path)
        }
      : null

  const menuDelete: DeleteTargetAction | null = documents
    ? {
        count: documents.deletableCount,
        enabled: editable,
        run: documents.onDelete,
        ...(documents.onBulk ? { bulk: documents.onBulk } : {})
      }
    : null

  const selectedVisible = rows.some((row) => row.id === current.selectedId)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className={`${TREE_GRID} shrink-0 border-b border-border bg-panel px-2 text-ui-sm font-semibold tracking-wide text-fg-muted uppercase`}
        aria-hidden="true"
      >
        <div className="truncate py-row-y">{t('tree.key')}</div>
        <div className="truncate py-row-y">{t('tree.value')}</div>
        <div className="truncate py-row-y">{t('tree.type')}</div>
      </div>
      <CopyContextMenu
        target={menuTarget}
        documentsFor={
          documents ? (target) => documents.documentsForCopy(target.rootIndex) : undefined
        }
        edit={menuEdit}
        remove={menuDelete}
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
                  height={rowHeight}
                  expanded={row.expandable && current.expanded.has(row.id)}
                  focused={focused}
                  selected={documents ? documentSelected : focused}
                  outlined={documents !== undefined && focused && !documentSelected}
                  marked={isMarked(documents?.markers(row.rootIndex), row.path)}
                  error={row.isRoot ? (documents?.rootError(row.rootIndex) ?? null) : null}
                  editing={editing?.id === row.id ? editing.mode : null}
                  onToggle={() => toggle(row)}
                  onMouseDown={(event) => {
                    // Shift / Ctrl+click select documents, not text across the rows.
                    if (event.shiftKey || event.ctrlKey || event.metaKey) {
                      event.preventDefault()
                      scrollRef.current?.focus({ preventScroll: true })
                    }
                  }}
                  onClick={(event) => {
                    setState({ ...current, selectedId: row.id })
                    documents?.onSelect(row.rootIndex, modifiersOf(event))
                  }}
                  onDoubleClick={() => {
                    if (row.isRoot && documents) documents.onOpenDocument(row.rootIndex)
                    else if (row.expandable) toggle(row)
                  }}
                  onValueDoubleClick={editable && !row.isRoot ? () => startEdit(row) : undefined}
                  onKeyDoubleClick={
                    editable && renameBlock(row.path, row.isIndex) === null
                      ? () => startRename(row)
                      : undefined
                  }
                  onContextMenu={() => {
                    setMenuRow(row)
                    setState({ ...current, selectedId: row.id })
                    if (documents && !documents.selected.has(row.rootIndex)) {
                      documents.onSelect(row.rootIndex, {})
                    }
                  }}
                  onConfirmEdit={(value, how) => {
                    finishEdit(row, how)
                    documents?.onEditValue(row.rootIndex, row.path, value)
                  }}
                  validateKey={(key) => validateKey(row, key)}
                  onConfirmRename={(key, how) => {
                    finishEdit(row, how, key)
                    documents?.onRenameField(row.rootIndex, row.path, key)
                  }}
                  onCancelEdit={(how) => finishEdit(row, how)}
                />
              )
            })}
          </div>
        </div>
      </CopyContextMenu>
    </div>
  )
}
