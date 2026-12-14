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
import { bsonTypeOf, displayValue, isContainerType, toneOf } from './bson-types'
import { CopyContextMenu, type CopyTarget } from './CopyContextMenu'
import { ExpandBoxIcon } from './icons'
import { cellKey, collectColumns, fieldValue } from './table-model'
import { childEntries } from './tree-model'
import { TONE_CLASSES, useContainerSummary, ValueText } from './value-display'

interface DocumentRow {
  index: number
  document: unknown
}

const features = tableFeatures({ columnSizingFeature, columnResizingFeature })
const columnHelper = createColumnHelper<typeof features, DocumentRow>()

const ROW_HEIGHT = 33
const ID_COLUMN_SIZE = 240
const COLUMN_SIZE = 160

interface TableViewProps {
  documents: readonly unknown[]
  /** Accessible name (already translated). */
  ariaLabel: string
}

/**
 * Table of documents (mockup 02): one column per top-level field, sticky header, resizable
 * columns, virtualised rows. Sub-documents and arrays show `{ n fields }` / `[ n elements ]`
 * and expand in place into one `key: value` line per child.
 */
export function TableView({ documents, ariaLabel }: TableViewProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const summary = useContainerSummary()

  const data = useMemo<DocumentRow[]>(
    () => documents.map((document, index) => ({ index, document })),
    [documents]
  )
  const columns = useMemo(
    () =>
      collectColumns(documents).map((field) =>
        columnHelper.display({
          id: field,
          header: field,
          size: field === '_id' ? ID_COLUMN_SIZE : COLUMN_SIZE,
          minSize: 60,
          maxSize: 2000
        })
      ),
    [documents]
  )
  const table = useTable({
    features,
    columns,
    data,
    columnResizeMode: 'onChange',
    enableColumnResizing: true
  })

  const [expandedCells, setExpandedCells] = useState<ReadonlySet<string>>(() => new Set())
  // Another page or query: start with every cell collapsed.
  const [shownDocuments, setShownDocuments] = useState(documents)
  if (shownDocuments !== documents) {
    setShownDocuments(documents)
    setExpandedCells(new Set())
  }
  const [menuTarget, setMenuTarget] = useState<CopyTarget | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const rows = table.getRowModel().rows
  // The virtualizer is used as documented; this app does not run the React Compiler.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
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

  const totalWidth = table.getTotalSize()
  const headers = table.getHeaderGroups()[0]?.headers ?? []

  return (
    <CopyContextMenu target={menuTarget}>
      <div
        ref={scrollRef}
        role="table"
        aria-label={ariaLabel}
        aria-rowcount={rows.length + 1}
        tabIndex={0}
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
          <div
            role="rowgroup"
            style={{ height: virtualizer.getTotalSize() }}
            className="relative select-text"
          >
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]
              if (!row) return null
              const { document, index } = row.original
              return (
                <div
                  key={row.id}
                  role="row"
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  style={{ transform: `translateY(${item.start}px)` }}
                  className="absolute top-0 left-0 flex min-h-[33px] w-full border-b border-border/60 hover:bg-hover"
                >
                  {row.getAllCells().map((cell) => {
                    const field = cell.column.id
                    const found = fieldValue(document, field)
                    const key = cellKey(index, field)
                    return (
                      <div
                        key={cell.id}
                        role="cell"
                        style={{ width: cell.column.getSize() }}
                        onContextMenu={() =>
                          setMenuTarget(
                            found.present
                              ? { value: found.value, document, key: field }
                              : { value: document, document, key: null }
                          )
                        }
                        className="min-w-0 shrink-0 overflow-hidden border-r border-border/60 px-3 py-1.5"
                      >
                        {found.present && (
                          <TableCellValue
                            value={found.value}
                            expanded={expandedCells.has(key)}
                            onToggle={() => toggleCell(key)}
                            summary={summary}
                            expandLabel={t('table.expand')}
                            collapseLabel={t('table.collapse')}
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
  collapseLabel
}: TableCellValueProps): React.JSX.Element {
  const type = bsonTypeOf(value)
  const numeric = toneOf(type) === 'number'
  if (!isContainerType(type)) {
    return (
      <div className={`flex min-w-0 ${numeric ? 'justify-end' : ''}`}>
        <ValueText value={value} type={type} format="compact" summary={summary} />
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
        <span className="truncate font-mono">{summary(value, type)}</span>
      </button>
      {expanded && (
        <div className="mt-1 flex flex-col gap-0.5 border-l border-border pl-2 font-mono text-ui-sm">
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
