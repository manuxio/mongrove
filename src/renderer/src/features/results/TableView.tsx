import { useMemo, useRef, useState } from 'react'
import {
  columnResizingFeature,
  columnSizingFeature,
  createColumnHelper,
  tableFeatures,
  useTable
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import { editableTypeOf, isContainer } from '@shared/documents/typed-values'
import { copyDocuments } from '../documents/copy'
import { keyProblem } from '../documents/editor/editor-model'
import type { EndHow } from '../documents/inline-edit'
import { isMarked } from '../documents/pending-changes'
import { modifiersOf } from '../documents/selection'
import { bsonTypeOf, displayValue, isContainerType, toneOf } from './bson-types'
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
  tableFieldTarget,
  tableRowTarget
} from './edit-navigation'
import { ExpandBoxIcon } from './icons'
import { TableCellEditor } from './TableCellEditor'
import { cellKey, collectColumns, f2Field, fieldValue } from './table-model'
import { childEntries } from './tree-model'
import { TONE_CLASSES, useContainerSummary, ValueText } from './value-display'
import { useRowHeight } from '../../app/density'

interface DocumentRow {
  index: number
  document: unknown
}

const features = tableFeatures({ columnSizingFeature, columnResizingFeature })
const columnHelper = createColumnHelper<typeof features, DocumentRow>()

/** Row height in px at comfortable density: one text line, cell padding, border. */
const ROW_HEIGHT = 33
const ID_COLUMN_SIZE = 240
const COLUMN_SIZE = 160

interface TableViewProps {
  documents: readonly unknown[]
  /** Accessible name (already translated). */
  ariaLabel: string
  /** Selection, inline editing and document copies. */
  handlers?: DocumentViewHandlers
  /** Changes with the page (another page or query): collapses the cells. Default: `documents`. */
  pageKey?: unknown
}

interface EditingCell {
  key: string
  mode: 'value' | 'key'
}

interface MenuCell {
  index: number
  document: unknown
  field: string | null
  value: unknown
}

/**
 * Table of documents (mockup 02): one column per top-level field, sticky header, resizable
 * columns, virtualised rows. Sub-documents and arrays show `{ n fields }` / `[ n elements ]`
 * and expand in place into one `key: value` line per child. Click selects a row (Ctrl /
 * Shift extend), double-click or F2 edits a value in a popover under the cell, Ctrl+A /
 * Ctrl+C select / copy rows. While editing, Tab / Shift+Tab move to the next / previous
 * cell of the row and ↓ / ↑ to the same column of the next / previous document.
 */
export function TableView({
  documents,
  ariaLabel,
  handlers,
  pageKey = documents
}: TableViewProps): React.JSX.Element {
  const { t } = useTranslation(['results', 'documents'])
  const summary = useContainerSummary()

  const data = useMemo<DocumentRow[]>(
    () => documents.map((document, index) => ({ index, document })),
    [documents]
  )
  const fields = useMemo(() => collectColumns(documents), [documents])
  const columns = useMemo(
    () =>
      fields.map((field) =>
        columnHelper.display({
          id: field,
          header: field,
          size: field === '_id' ? ID_COLUMN_SIZE : COLUMN_SIZE,
          minSize: 60,
          maxSize: 2000
        })
      ),
    [fields]
  )
  const table = useTable({
    features,
    columns,
    data,
    columnResizeMode: 'onChange',
    enableColumnResizing: true
  })

  const [expandedCells, setExpandedCells] = useState<ReadonlySet<string>>(() => new Set())
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null)
  // Last clicked cell: F2 edits it when its row is selected.
  const [activeCell, setActiveCell] = useState<{ index: number; field: string } | null>(null)
  // Another page or query: start with every cell collapsed.
  const [shownPage, setShownPage] = useState(pageKey)
  if (shownPage !== pageKey) {
    setShownPage(pageKey)
    setExpandedCells(new Set())
    setEditingCell(null)
    setActiveCell(null)
  }
  const [menuCell, setMenuCell] = useState<MenuCell | null>(null)
  const editable = handlers?.editable === true
  const scrollRef = useRef<HTMLDivElement>(null)
  const rows = table.getRowModel().rows
  const rowHeight = useRowHeight(ROW_HEIGHT)
  // The virtualizer is used as documented; this app does not run the React Compiler.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 8
  })

  const toggleCell = (key: string): void => {
    setExpandedCells((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  /** Inline edit of a top-level value; containers, missing fields and odd types open the editor. */
  const startEdit = (index: number, document: unknown, field: string): void => {
    if (!handlers || !editable) return
    const found = fieldValue(document, field)
    const type = found.present ? editableTypeOf(found.value) : null
    if (type === null || isContainer(type)) handlers.onOpenDocument(index)
    else setEditingCell({ key: cellKey(index, field), mode: 'value' })
  }

  /** Inline rename of a top-level field (not `_id`). */
  const startRename = (index: number, field: string): void => {
    if (!handlers || !editable || field === '_id') return
    setEditingCell({ key: cellKey(index, field), mode: 'key' })
  }

  /** Leaves editing; the table takes the focus back unless the user clicked elsewhere. */
  const endEdit = (how: EndHow): void => {
    setEditingCell(null)
    if (how !== 'outside') scrollRef.current?.focus()
  }

  /**
   * Ends the edit of a cell: Tab / Shift+Tab go on to the next / previous cell of the row
   * (its value), ↓ / ↑ to the same column of the next / previous document (same kind of
   * edit); anything else, or no such cell, leaves editing. `newKey` is the applied name of a
   * renamed field.
   */
  const finishCellEdit = (
    index: number,
    document: unknown,
    field: string,
    how: EndHow,
    newKey: string | null = null
  ): void => {
    const mode = editingCell?.mode ?? 'value'
    let target: { index: number; field: string; mode: 'value' | 'key' } | null = null
    if (editingCell && (how === 'next' || how === 'previous')) {
      const forward = how === 'next'
      const found = fieldValue(document, field)
      const own = mode === 'key' && forward && found.present && inlineEditable(found.value)
      const next = own
        ? (newKey ?? field)
        : tableFieldTarget(document, fields, field, forward, inlineEditable)
      if (next !== null) target = { index, field: next, mode: 'value' }
    } else if (editingCell && isEditNavigation(how)) {
      const next = tableRowTarget(documents, index, field, how === 'down', mode, inlineEditable)
      if (next !== null) target = { index: next, field, mode }
    }
    if (!target) {
      endEdit(how)
      return
    }
    setEditingCell({ key: cellKey(target.index, target.field), mode: target.mode })
    setActiveCell({ index: target.index, field: target.field })
    if (target.index !== index) {
      virtualizer.scrollToIndex(target.index, { align: 'auto' })
      handlers?.onSelect(target.index, {})
    }
  }

  /** F2: the active cell of a selected row, else the first editable field of the selection. */
  const editWithF2 = (): void => {
    if (!handlers) return
    const index =
      activeCell && handlers.selected.has(activeCell.index)
        ? activeCell.index
        : [...handlers.selected].sort((a, b) => a - b)[0]
    if (index === undefined) return
    const document = documents[index]
    const active = activeCell?.index === index ? activeCell.field : null
    const field = f2Field(document, fields, active, inlineEditable)
    if (field !== null) startEdit(index, document, field)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!handlers || fromField(event)) return
    // The editor lost the focus: Escape still leaves editing.
    if (event.key === 'Escape' && editingCell) {
      event.preventDefault()
      endEdit('key')
      return
    }
    if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (!editable) return
      event.preventDefault()
      editWithF2()
      return
    }
    if (!isCtrl(event)) return
    const key = event.key.toLowerCase()
    if (key === 'a') {
      event.preventDefault()
      handlers.onSelectAll()
    } else if (key === 'c') {
      const first = [...handlers.selected][0]
      if (first === undefined) return
      event.preventDefault()
      copyDocuments(handlers.documentsForCopy(first))
    }
  }

  const menuTarget: CopyTarget | null = menuCell
    ? {
        value: menuCell.value,
        document: menuCell.document,
        key: menuCell.field,
        path: menuCell.field === null ? [] : [menuCell.field],
        rootIndex: menuCell.index
      }
    : null
  const menuField = menuCell?.field ?? null
  const menuEdit: EditTargetActions | null =
    handlers && editable && menuCell && menuField !== null
      ? {
          edit: () => startEdit(menuCell.index, menuCell.document, menuField),
          rename: menuField === '_id' ? undefined : () => startRename(menuCell.index, menuField),
          renameBlocked: menuField === '_id' ? t('documents:menu.renameId') : undefined,
          remove:
            menuField === '_id'
              ? undefined
              : () => handlers.onRemoveField(menuCell.index, [menuField]),
          addAfter: () => handlers.onAddFieldAfter(menuCell.index, [menuField])
        }
      : null

  const menuDelete: DeleteTargetAction | null = handlers
    ? {
        count: handlers.deletableCount,
        enabled: editable,
        run: handlers.onDelete,
        ...(handlers.onBulk ? { bulk: handlers.onBulk } : {})
      }
    : null

  const totalWidth = table.getTotalSize()
  const headers = table.getHeaderGroups()[0]?.headers ?? []

  return (
    <CopyContextMenu
      target={menuTarget}
      documentsFor={handlers ? (target) => handlers.documentsForCopy(target.rootIndex) : undefined}
      edit={menuEdit}
      remove={menuDelete}
    >
      <div
        ref={scrollRef}
        role="table"
        aria-label={ariaLabel}
        aria-rowcount={rows.length + 1}
        aria-multiselectable={handlers ? true : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="relative h-full min-h-0 overflow-auto focus-visible:outline-offset-[-2px]"
      >
        <div style={{ width: totalWidth }} className="min-w-full">
          <div role="rowgroup" className="sticky top-0 z-10 bg-panel">
            <div role="row" className="flex border-b border-border">
              {headers.map((header) => (
                <div
                  key={header.id}
                  role="columnheader"
                  style={{ width: header.getSize() }}
                  className="relative shrink-0 truncate border-r border-border px-3 py-2 font-medium text-fg-muted"
                >
                  {header.column.id}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t('table.resize', { column: header.column.id })}
                    onMouseDown={header.getResizeHandler()}
                    onTouchStart={header.getResizeHandler()}
                    onDoubleClick={() => header.column.resetSize()}
                    className={`absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none select-none hover:bg-accent ${
                      header.column.getIsResizing() ? 'bg-accent' : ''
                    }`}
                  />
                </div>
              ))}
            </div>
          </div>
          <div role="rowgroup" style={{ height: virtualizer.getTotalSize() }} className="relative">
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]
              if (!row) return null
              const { document, index } = row.original
              const selected = handlers?.selected.has(index) === true
              const markers = handlers?.markers(index)
              const error = handlers?.rootError(index) ?? null
              return (
                <div
                  key={row.id}
                  role="row"
                  aria-selected={handlers ? selected : undefined}
                  title={error ?? undefined}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  style={{ minHeight: rowHeight, transform: `translateY(${item.start}px)` }}
                  onMouseDown={(event) => {
                    // Shift / Ctrl+click select documents, not text across the rows.
                    if (event.shiftKey || event.ctrlKey || event.metaKey) {
                      event.preventDefault()
                      scrollRef.current?.focus({ preventScroll: true })
                    }
                  }}
                  onClick={(event) => handlers?.onSelect(index, modifiersOf(event))}
                  className={`absolute top-0 left-0 flex w-full border-b border-border/60 select-none ${
                    selected ? 'bg-accent-subtle' : 'hover:bg-hover'
                  }`}
                >
                  {(markers || error) && (
                    <span
                      aria-hidden="true"
                      className={`absolute inset-y-0 left-0 z-[1] w-0.5 ${error ? 'bg-danger' : 'bg-warning'}`}
                    />
                  )}
                  {row.getAllCells().map((cell) => {
                    const field = cell.column.id
                    const found = fieldValue(document, field)
                    const key = cellKey(index, field)
                    return (
                      <div
                        key={cell.id}
                        role="cell"
                        style={{ width: cell.column.getSize() }}
                        onContextMenu={() => {
                          setMenuCell(
                            found.present
                              ? { index, document, field, value: found.value }
                              : { index, document, field: null, value: document }
                          )
                          if (handlers && !handlers.selected.has(index))
                            handlers.onSelect(index, {})
                        }}
                        onClick={() => setActiveCell({ index, field })}
                        onDoubleClick={
                          editable ? () => startEdit(index, document, field) : undefined
                        }
                        className="relative min-w-0 shrink-0 overflow-hidden border-r border-border/60 px-3 py-row-y"
                      >
                        {found.present && (
                          <TableCellValue
                            value={found.value}
                            expanded={expandedCells.has(key)}
                            onToggle={() => toggleCell(key)}
                            summary={summary}
                            expandLabel={t('table.expand')}
                            collapseLabel={t('table.collapse')}
                            marked={isMarked(markers, [field])}
                          />
                        )}
                        {editingCell?.key === key && found.present && (
                          <TableCellEditor
                            mode={editingCell.mode}
                            field={field}
                            value={found.value}
                            validateKey={(newKey) => {
                              const problem = keyProblem(document, [field], newKey)
                              return problem ? t(problem.code, problem.values ?? {}) : null
                            }}
                            onConfirmValue={(value, how) => {
                              finishCellEdit(index, document, field, how)
                              handlers?.onEditValue(index, [field], value)
                            }}
                            onConfirmRename={(newKey, how) => {
                              finishCellEdit(index, document, field, how, newKey)
                              handlers?.onRenameField(index, [field], newKey)
                            }}
                            onCancel={(how) => finishCellEdit(index, document, field, how)}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </CopyContextMenu>
  )
}

interface TableCellValueProps {
  value: unknown
  /** Has pending changes (amber underline). */
  marked: boolean
  expanded: boolean
  onToggle: () => void
  summary: ReturnType<typeof useContainerSummary>
  expandLabel: string
  collapseLabel: string
}

function TableCellValue({
  value,
  expanded,
  onToggle,
  summary,
  expandLabel,
  collapseLabel,
  marked
}: TableCellValueProps): React.JSX.Element {
  const type = bsonTypeOf(value)
  const numeric = toneOf(type) === 'number'
  if (!isContainerType(type)) {
    return (
      <div className={`flex min-w-0 select-text ${numeric ? 'justify-end' : ''}`}>
        <ValueText
          value={value}
          type={type}
          format="compact"
          summary={summary}
          className={marked ? 'underline decoration-warning' : ''}
        />
      </div>
    )
  }
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={expanded ? collapseLabel : expandLabel}
        onClick={onToggle}
        className="flex max-w-full items-center gap-1.5 text-fg-muted hover:text-fg"
      >
        <ExpandBoxIcon expanded={expanded} className="shrink-0" />
        <span className={`truncate font-mono ${marked ? 'underline decoration-warning' : ''}`}>
          {summary(value, type)}
        </span>
      </button>
      {expanded && (
        <div className="mt-1 flex flex-col gap-0.5 border-l border-border pl-2 font-mono text-ui-sm select-text">
          {childEntries(value).map(([key, child]) => {
            const childType = bsonTypeOf(child)
            return (
              <div key={key} className="flex min-w-0 gap-1.5">
                <span className="shrink-0 text-accent-text">{key}</span>
                <span className={`truncate ${TONE_CLASSES[toneOf(childType)]}`}>
                  {isContainerType(childType)
                    ? summary(child, childType)
                    : displayValue(child, childType)}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
