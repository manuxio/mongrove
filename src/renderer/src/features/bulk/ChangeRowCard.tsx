import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CHANGE_OPS,
  NUMERIC_VALUE_TYPES,
  OPERATOR_OF,
  VALUE_OPS,
  type BuilderIssue,
  type ChangeOp,
  type ChangeRow
} from '@shared/bulk/builder'
import type { CollectionRef } from '@shared/types/explorer'
import { FieldError } from '@renderer/components/ui/Field'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon } from '@renderer/components/ui/icons'
import { NativeSelect } from '@renderer/components/ui/Select'
import { FieldPicker } from './FieldPicker'
import { ArrowDownIcon, ArrowUpIcon } from './icons'
import { issueAt, useIssueText } from './issues'
import { Labeled, TemplateEditor } from './TemplateEditor'
import { changeValueType } from './ValueInput'
import { ValueInput } from './ValueInput'

interface ChangeRowCardProps {
  row: ChangeRow
  index: number
  count: number
  target: CollectionRef
  issues: readonly BuilderIssue[]
  /** Show the problems (after the first edit or a run attempt, not on an empty new row). */
  showIssues: boolean
  onChange: (update: (row: ChangeRow) => ChangeRow) => void
  onRemove: () => void
  onMove: (by: -1 | 1) => void
  autoFocus?: boolean
}

/** One change of the builder: field, operation, arguments (features/bulk-changes.md). */
export function ChangeRowCard({
  row,
  index,
  count,
  target,
  issues,
  showIssues,
  onChange,
  onRemove,
  onMove,
  autoFocus
}: ChangeRowCardProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const issueText = useIssueText()
  const errorsId = useId()
  const shown = showIssues ? issues : []
  const label = t('row.label', { index: index + 1 })

  const operationLabel = (op: ChangeOp): string =>
    op === 'compute' ? t('ops.compute') : `${t(`ops.${op}`)}  ·  ${OPERATOR_OF[op]}`

  const setOp = (op: ChangeOp): void =>
    onChange((current) => {
      // Increment and multiply need a number: keep the value when it is one.
      const numeric = op === 'inc' || op === 'mul'
      const value =
        numeric && !NUMERIC_VALUE_TYPES.includes(current.value.type)
          ? changeValueType(current.value, 'int32')
          : current.value
      return { ...current, op, value }
    })

  return (
    <li
      aria-label={label}
      className="group flex flex-col gap-3 rounded-panel border border-border bg-surface p-3"
    >
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <span
          aria-hidden="true"
          className="mb-1.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-muted font-mono text-ui-xs text-fg-muted"
        >
          {index + 1}
        </span>
        <Labeled label={t('row.field')} className="min-w-48 flex-1">
          <FieldPicker
            value={row.field}
            onChange={(field) => onChange((current) => ({ ...current, field }))}
            target={target}
            ariaLabel={t('row.fieldOf', { name: label })}
            placeholder={t('row.fieldPlaceholder')}
            invalid={!!issueAt(shown, 'field')}
            describedBy={shown.length > 0 ? errorsId : undefined}
            autoFocus={autoFocus}
          />
        </Labeled>
        <Labeled label={t('row.operation')} className="min-w-60 flex-1">
          <NativeSelect<ChangeOp>
            ariaLabel={t('row.operationOf', { name: label })}
            value={row.op}
            onChange={setOp}
            options={CHANGE_OPS.map((op) => ({ value: op, label: operationLabel(op) }))}
          />
        </Labeled>
        <div className="mb-0.5 flex shrink-0 items-center">
          <IconButton
            size="sm"
            label={t('row.moveUp', { name: label })}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUpIcon />
          </IconButton>
          <IconButton
            size="sm"
            label={t('row.moveDown', { name: label })}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDownIcon />
          </IconButton>
          <IconButton size="sm" label={t('row.remove', { name: label })} onClick={onRemove}>
            <CloseIcon />
          </IconButton>
        </div>
      </div>

      {(VALUE_OPS.includes(row.op) || row.op === 'rename' || row.op === 'compute') && (
        <div className="ml-9 flex min-w-0 flex-col gap-3 border-l-2 border-border pl-3">
          {VALUE_OPS.includes(row.op) && (
            <Labeled label={t(`argument.${row.op}`)}>
              <ValueInput
                value={row.value}
                onChange={(value) => onChange((current) => ({ ...current, value }))}
                types={row.op === 'inc' || row.op === 'mul' ? NUMERIC_VALUE_TYPES : undefined}
                ariaLabel={t('row.valueOf', { name: label })}
                invalid={!!issueAt(shown, 'value')}
                describedBy={shown.length > 0 ? errorsId : undefined}
              />
            </Labeled>
          )}
          {row.op === 'rename' && (
            <Labeled label={t('argument.rename')}>
              <FieldPicker
                value={row.newName}
                onChange={(newName) => onChange((current) => ({ ...current, newName }))}
                target={target}
                ariaLabel={t('row.newNameOf', { name: label })}
                invalid={!!issueAt(shown, 'newName')}
              />
            </Labeled>
          )}
          {row.op === 'compute' && (
            <TemplateEditor
              spec={row.compute}
              onChange={(compute) => onChange((current) => ({ ...current, compute }))}
              field={row.field}
              target={target}
              issues={shown}
            />
          )}
        </div>
      )}

      {shown.length > 0 && (
        <div id={errorsId} className="ml-9 flex flex-col gap-0.5">
          {shown.map((issue, i) => (
            <FieldError key={i}>{issueText(issue)}</FieldError>
          ))}
        </div>
      )}
    </li>
  )
}
