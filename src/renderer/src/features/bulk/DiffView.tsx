import { useTranslation } from 'react-i18next'
import { formatShellValue } from '@shared/query/shell-format'
import { Badge } from '@renderer/components/ui/Badge'
import { cx } from '@renderer/components/ui/cx'
import {
  BSON_TYPE_NAMES,
  displayValue,
  isContainerType,
  type BsonType
} from '../results/bson-types'
import type { DiffLine } from './preview-model'

const MAX_VALUE_LENGTH = 400

/** A value in shell syntax on one line (containers too), shortened when long. */
function valueText(value: unknown, type: BsonType | undefined): string {
  const text = type && !isContainerType(type) ? displayValue(value, type) : formatShellValue(value)
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text
}

function ValueLine({
  sign,
  value,
  type
}: {
  sign: '−' | '+' | null
  value: unknown
  type: BsonType | undefined
}): React.JSX.Element {
  const text = valueText(value, type)
  return (
    <div
      className={cx(
        'flex min-w-0 items-start gap-2 rounded-chip px-2 py-0.5 font-mono',
        sign === '−' && 'bg-danger/10',
        sign === '+' && 'bg-success/10'
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          'w-3 shrink-0 text-center select-none',
          sign === '−' && 'text-danger',
          sign === '+' && 'text-success'
        )}
      >
        {sign ?? ''}
      </span>
      <span
        title={text}
        className={cx(
          'min-w-0 break-all whitespace-pre-wrap select-text',
          sign === '−' && 'text-fg line-through decoration-danger/70',
          sign === null && 'text-fg-muted'
        )}
      >
        {text}
      </span>
    </div>
  )
}

/**
 * The changes of one document (features/bulk-changes.md, "Diff"): each field with its old
 * value struck through on red and its new value on green; type changes, new and removed
 * fields marked. `mode="delete"` lists the fields of a document that will be deleted.
 */
export function DiffView({
  lines,
  label,
  mode = 'update'
}: {
  lines: readonly DiffLine[]
  /** Accessible name of the list. */
  label: string
  mode?: 'update' | 'delete'
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  return (
    <ul aria-label={label} className="flex flex-col divide-y divide-border">
      {lines.map((line) => {
        const typeChange =
          line.kind === 'type' && line.beforeType && line.afterType
            ? `${BSON_TYPE_NAMES[line.beforeType]} → ${BSON_TYPE_NAMES[line.afterType]}`
            : null
        return (
          <li key={`${line.kind}:${line.path}`} className="flex flex-col gap-1 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                className={cx(
                  'min-w-0 font-mono break-all',
                  line.kind === 'unchanged' ? 'text-fg-muted' : 'font-medium text-fg'
                )}
              >
                {line.path}
              </span>
              {typeChange && <Badge tone="warning">{typeChange}</Badge>}
              {line.kind === 'added' && <Badge tone="success">{t('preview.new')}</Badge>}
              {line.kind === 'removed' && mode === 'update' && (
                <Badge tone="danger">{t('preview.removed')}</Badge>
              )}
              {(line.kind === 'changed' || line.kind === 'unchanged') && line.afterType && (
                <span className="font-mono text-ui-xs text-fg-muted">
                  {BSON_TYPE_NAMES[line.afterType]}
                </span>
              )}
              {mode === 'delete' && line.beforeType && (
                <span className="font-mono text-ui-xs text-fg-muted">
                  {BSON_TYPE_NAMES[line.beforeType]}
                </span>
              )}
            </div>
            {line.kind === 'unchanged' ? (
              <ValueLine sign={null} value={line.after} type={line.afterType} />
            ) : mode === 'delete' ? (
              <ValueLine sign={null} value={line.before} type={line.beforeType} />
            ) : (
              <>
                {line.kind !== 'added' && (
                  <ValueLine sign="−" value={line.before} type={line.beforeType} />
                )}
                {line.kind !== 'removed' && (
                  <ValueLine sign="+" value={line.after} type={line.afterType} />
                )}
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}
