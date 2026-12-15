/**
 * The *Fields* tab of the document editor (mockup 10): one row per field with Key, Type,
 * Value and ×; containers expand with + / −; changed rows have an amber bar, new rows a
 * green one.
 */
import { useId, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { cx } from '@renderer/components/ui/cx'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Input } from '@renderer/components/ui/Input'
import { CloseIcon } from '@renderer/components/ui/icons'
import { BSON_TYPE_NAMES, bsonTypeOf, displayValue } from '@renderer/features/results/bson-types'
import { ExpandBoxIcon } from '@renderer/features/results/icons'
import { fieldPathText } from '@shared/documents/copy-format'
import type { DocumentPath } from '@shared/documents/paths'
import {
  keyProblem,
  rowStatus,
  type DocumentEditorMode,
  type FieldRow,
  type RowStatus
} from './editor-model'
import { InlineError } from './InlineError'
import { TypedValueInput } from './TypedValueInput'

export interface FieldsGridProps {
  mode: DocumentEditorMode
  document: Record<string, unknown>
  rows: readonly FieldRow[]
  statuses: ReadonlyMap<string, RowStatus>
  selectedId: string | null
  /** Row whose key is being renamed. */
  editingKeyId: string | null
  onSelect: (path: DocumentPath) => void
  onToggle: (path: DocumentPath) => void
  onEditKey: (path: DocumentPath | null) => void
  onRename: (path: DocumentPath, newKey: string) => void
  /** Translated error of a key being renamed (null when valid or done). */
  onKeyError: (path: DocumentPath, error: string | null) => void
  onValueChange: (path: DocumentPath, value: unknown) => void
  /** Translated error of a value field (null when valid again). */
  onValueError: (path: DocumentPath, error: string | null) => void
  onRemove: (path: DocumentPath) => void
}

const GRID = 'grid grid-cols-[2rem_minmax(7rem,1fr)_minmax(0,2.4fr)_2rem] items-start gap-x-3'
const INDENT_REM = 1

export function FieldsGrid(props: FieldsGridProps): React.JSX.Element {
  const { t } = useTranslation('documentEditor')
  return (
    <div className="flex min-w-0 flex-col">
      <div
        className={cx(
          GRID,
          'sticky top-0 z-10 border-b border-border bg-surface px-3 py-2 text-ui-sm font-semibold tracking-wide text-fg-muted uppercase'
        )}
      >
        <span />
        <span>{t('fields.key')}</span>
        <div className="flex gap-2">
          <span className="w-36 shrink-0">{t('fields.type')}</span>
          <span>{t('fields.value')}</span>
        </div>
        <span />
      </div>
      {props.rows.length === 0 ? (
        <p className="px-5 py-6 text-fg-muted">{t('fields.empty')}</p>
      ) : (
        <div role="list">
          {props.rows.map((row) => (
            <FieldRowView key={row.id} row={row} {...props} />
          ))}
        </div>
      )}
    </div>
  )
}

function FieldRowView({
  row,
  mode,
  document,
  statuses,
  selectedId,
  editingKeyId,
  onSelect,
  onToggle,
  onEditKey,
  onRename,
  onKeyError,
  onValueChange,
  onValueError,
  onRemove
}: FieldsGridProps & { row: FieldRow }): React.JSX.Element {
  const { t } = useTranslation('documentEditor')
  const isId = row.path.length === 1 && row.key === '_id'
  const readOnly = mode === 'view' || (mode === 'edit' && isId)
  const status = rowStatus(row.path, statuses)
  const selected = selectedId === row.id
  const label = fieldPathText(row.path)

  return (
    <div
      role="listitem"
      onClick={() => onSelect(row.path)}
      className={cx(
        GRID,
        'relative border-b border-border/60 px-3 py-1.5',
        selected
          ? 'bg-accent-subtle'
          : status === 'changed'
            ? 'bg-warning/5'
            : status === 'new'
              ? 'bg-success/5'
              : undefined
      )}
    >
      {status && (
        <span
          aria-hidden="true"
          className={cx(
            'absolute inset-y-1.5 left-1 w-1 rounded-full',
            status === 'changed' ? 'bg-warning' : 'bg-success'
          )}
        />
      )}
      <div className="flex h-control items-center justify-center">
        {row.container && (
          <IconButton
            size="xs"
            label={
              row.expanded
                ? t('fields.collapse', { key: label })
                : t('fields.expand', { key: label })
            }
            aria-expanded={row.expanded}
            onClick={(event) => {
              event.stopPropagation()
              onToggle(row.path)
            }}
          >
            <ExpandBoxIcon expanded={row.expanded} />
          </IconButton>
        )}
      </div>
      <div
        className="flex min-h-control min-w-0 items-center"
        style={{ paddingLeft: `${row.depth * INDENT_REM}rem` }}
      >
        {editingKeyId === row.id && !readOnly && !row.inArray ? (
          <KeyEditor
            document={document}
            path={row.path}
            label={label}
            onDone={(newKey) => {
              onKeyError(row.path, null)
              onEditKey(null)
              if (newKey !== null && newKey !== row.key) onRename(row.path, newKey)
            }}
            onError={(error) => onKeyError(row.path, error)}
          />
        ) : readOnly || row.inArray ? (
          <span
            className={cx(
              'truncate font-mono select-text',
              row.inArray ? 'text-fg-muted' : 'text-accent-text'
            )}
            title={isId && mode === 'edit' ? t('fields.idReadOnly') : undefined}
          >
            {row.key}
          </span>
        ) : (
          <button
            type="button"
            className="max-w-full truncate rounded-chip px-1 text-left font-mono text-accent-text hover:bg-hover"
            aria-label={t('fields.rename', { key: label })}
            onClick={(event) => {
              event.stopPropagation()
              onSelect(row.path)
              onEditKey(row.path)
            }}
          >
            {row.key}
          </button>
        )}
      </div>
      <div className="min-w-0">
        {row.type === null ? (
          <NotEditableValue value={row.value} />
        ) : (
          <TypedValueInput
            value={row.value}
            type={row.type}
            disabled={readOnly}
            ariaLabel={t('fields.valueOf', { key: label })}
            typeAriaLabel={t('typeMenu.label', { key: label })}
            onChange={(next) => {
              if ('error' in next) {
                onValueError(row.path, next.error)
              } else {
                onValueError(row.path, null)
                onValueChange(row.path, next.value)
              }
            }}
          />
        )}
      </div>
      <div className="flex h-control items-center justify-center">
        {!readOnly && (
          <IconButton
            size="sm"
            label={t('fields.remove', { key: label })}
            onClick={(event) => {
              event.stopPropagation()
              onRemove(row.path)
            }}
          >
            <CloseIcon />
          </IconButton>
        )}
      </div>
    </div>
  )
}

/** DBRef, Symbol, Undefined: shown as they are, editable in the JSON tab only. */
function NotEditableValue({ value }: { value: unknown }): React.JSX.Element {
  const { t } = useTranslation('documentEditor')
  const text = displayValue(value)
  const name = BSON_TYPE_NAMES[bsonTypeOf(value)]
  return (
    <div className="flex min-h-control items-center gap-2">
      <span className="w-36 shrink-0 truncate px-2.5 text-fg-muted">{name}</span>
      <span
        className="min-w-0 flex-1 truncate font-mono text-fg-muted select-text"
        title={t('fields.notEditable', { type: name })}
      >
        {text}
      </span>
    </div>
  )
}

/** The key being renamed: Enter, Tab or blur confirm (when valid), Escape cancels. */
function KeyEditor({
  document,
  path,
  label,
  onDone,
  onError
}: {
  document: Record<string, unknown>
  path: DocumentPath
  label: string
  onDone: (newKey: string | null) => void
  onError: (error: string | null) => void
}): React.JSX.Element {
  const { t } = useTranslation('documentEditor')
  const [text, setText] = useState(path[path.length - 1] ?? '')
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()

  const check = (value: string): string | null => {
    const problem = keyProblem(document, path, value)
    return problem ? t(problem.code, problem.values ?? {}) : null
  }

  const confirm = (): void => {
    const problem = check(text)
    if (problem) {
      setError(problem)
      onError(problem)
      return
    }
    onDone(text)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' || (event.key === 'Tab' && !event.altKey && !event.ctrlKey)) {
      // Tab only ends the rename (like Enter); it never moves the focus out of the field,
      // so the dialog keeps the focus.
      event.preventDefault()
      event.stopPropagation()
      confirm()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onDone(null)
    }
  }

  return (
    <div
      className="group/field relative w-full min-w-0"
      onClick={(event) => event.stopPropagation()}
    >
      <Input
        mono
        autoFocus
        value={text}
        spellCheck={false}
        autoComplete="off"
        aria-label={t('fields.keyInput', { key: label })}
        invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        title={error ?? undefined}
        onChange={(event) => {
          setText(event.target.value)
          const problem = check(event.target.value)
          setError(problem)
          onError(problem)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (!check(text)) onDone(text)
        }}
      />
      {error && <InlineError id={errorId} message={error} />}
    </div>
  )
}
