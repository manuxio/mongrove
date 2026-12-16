import { useTranslation } from 'react-i18next'
import { editableTypeOf } from '@shared/documents/typed-values'
import { InlineKeyEditor } from '../documents/InlineKeyEditor'
import { InlineValueEditor } from '../documents/InlineValueEditor'
import type { EndHow } from '../documents/inline-edit'
import { AlertIcon, ExpandBoxIcon } from './icons'
import type { TreeRow } from './tree-model'
import { typeName, useContainerSummary, ValueText } from './value-display'

/** Row height in px at comfortable density (app/density.ts). */
export const ROW_HEIGHT = 28
const INDENT = 18
export const TREE_GRID = 'grid grid-cols-[minmax(12rem,2fr)_minmax(10rem,3fr)_minmax(6.5rem,9rem)]'

/** What is being edited in place in a row. */
export type RowEditing = 'value' | 'key' | null

export interface TreeRowItemProps {
  id: string
  row: TreeRow
  top: number
  /** Row height in px at the current density. */
  height: number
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
  editing: RowEditing
  onToggle: () => void
  onMouseDown: (event: React.MouseEvent) => void
  onClick: (event: React.MouseEvent) => void
  onDoubleClick: () => void
  onValueDoubleClick?: () => void
  onKeyDoubleClick?: () => void
  onContextMenu: () => void
  onConfirmEdit: (value: unknown, how: EndHow) => void
  /** Translated problem of a new key (empty, duplicate), or null when valid. */
  validateKey: (key: string) => string | null
  onConfirmRename: (key: string, how: EndHow) => void
  onCancelEdit: (how: EndHow) => void
}

/**
 * One row of the tree view. Editing a value spreads over the row: the type menu goes to the
 * right of the Key column, the value field fills the Value column.
 */
export function TreeRowItem(props: TreeRowItemProps): React.JSX.Element {
  const { row, selected, outlined, marked, editing } = props
  const editType = editing === 'value' ? editableTypeOf(row.value) : null
  return (
    <div
      id={props.id}
      role="treeitem"
      aria-level={row.depth + 1}
      aria-expanded={row.expandable ? props.expanded : undefined}
      aria-selected={selected}
      aria-current={props.focused ? true : undefined}
      onMouseDown={props.onMouseDown}
      onClick={props.onClick}
      onDoubleClick={props.onDoubleClick}
      onContextMenu={props.onContextMenu}
      style={{ height: props.height, transform: `translateY(${props.top}px)` }}
      className={`${TREE_GRID} absolute top-0 left-0 w-full items-center border-b border-border/60 px-2 select-none ${
        selected ? 'bg-accent-subtle' : 'hover:bg-hover'
      } ${outlined ? 'outline outline-1 -outline-offset-1 outline-accent' : ''} ${
        editing ? 'z-10' : ''
      }`}
    >
      {marked && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-warning" />}
      {editType ? (
        <InlineValueEditor
          value={row.value}
          type={editType}
          fieldKey={row.key}
          onConfirm={props.onConfirmEdit}
          onCancel={props.onCancelEdit}
          className="col-span-3 grid grid-cols-subgrid items-center"
          layout={({ typeMenu, value }) => (
            <>
              <KeyCell {...props}>
                <span className="ml-auto shrink-0 pr-2">{typeMenu}</span>
              </KeyCell>
              <div className="flex min-w-0 items-center pr-2">{value}</div>
              <div className="truncate text-fg-muted">{typeName(row.type)}</div>
            </>
          )}
        />
      ) : (
        <>
          <KeyCell {...props} />
          <ValueCell {...props} />
          <div className="truncate text-fg-muted">{typeName(row.type)}</div>
        </>
      )}
    </div>
  )
}

function KeyCell({
  row,
  expanded,
  editing,
  onToggle,
  onKeyDoubleClick,
  validateKey,
  onConfirmRename,
  onCancelEdit,
  children
}: TreeRowItemProps & { children?: React.ReactNode }): React.JSX.Element {
  const { t } = useTranslation('results')
  return (
    <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: row.depth * INDENT }}>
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
      {editing === 'key' ? (
        <InlineKeyEditor
          initial={row.key}
          validate={validateKey}
          onConfirm={onConfirmRename}
          onCancel={onCancelEdit}
          className="mr-2 flex-1"
        />
      ) : (
        <span
          className={`truncate font-mono select-text ${
            row.isRoot ? 'text-fg' : row.isIndex ? 'text-fg-muted' : 'text-accent-text'
          }`}
          onDoubleClick={
            onKeyDoubleClick
              ? (event) => {
                  event.stopPropagation()
                  onKeyDoubleClick()
                }
              : undefined
          }
        >
          {row.key}
        </span>
      )}
      {children}
    </div>
  )
}

function ValueCell({
  row,
  marked,
  error,
  onValueDoubleClick
}: TreeRowItemProps): React.JSX.Element {
  const summary = useContainerSummary()
  return (
    <div
      className="flex min-w-0 items-center gap-1.5 pr-2"
      onDoubleClick={
        onValueDoubleClick
          ? (event) => {
              event.stopPropagation()
              onValueDoubleClick()
            }
          : undefined
      }
    >
      {error ? (
        <span className="flex min-w-0 items-center gap-1 text-danger select-text" title={error}>
          <AlertIcon className="shrink-0" />
          <span className="truncate">{error}</span>
        </span>
      ) : (
        <ValueText
          value={row.value}
          type={row.type}
          format="shell"
          summary={summary}
          className={`select-text ${marked && !row.expandable ? 'underline decoration-warning' : ''}`}
        />
      )}
    </div>
  )
}
