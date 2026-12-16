import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ARITHMETIC_OPERATORS,
  ARRAY_FUNCTIONS,
  COMPARISONS,
  CONVERT_TARGETS,
  DATE_FUNCTIONS,
  DATE_UNITS,
  FALLBACKS,
  NUMERIC_VALUE_TYPES,
  OUTCOME_KINDS,
  STRING_FUNCTIONS,
  TEMPLATES,
  UNARY_COMPARISONS,
  emptyCase,
  type BuilderIssue,
  type ComputeSpec,
  type ConditionCase,
  type ConvertTarget,
  type Operand,
  type Outcome,
  type Template
} from '@shared/bulk/builder'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '@renderer/components/ui/Button'
import { cx } from '@renderer/components/ui/cx'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon } from '@renderer/components/ui/icons'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'
import { ExpressionEditor } from './ExpressionEditor'
import { FieldPicker } from './FieldPicker'
import { issueAt } from './issues'
import { ValueInput } from './ValueInput'

/** `$convert` targets by their BSON type name (syntax: not translated). */
const CONVERT_NAMES: Readonly<Record<ConvertTarget, string>> = {
  int: 'Int32',
  long: 'Int64',
  double: 'Double',
  decimal: 'Decimal128',
  string: 'String',
  date: 'Date',
  objectId: 'ObjectId',
  bool: 'Boolean'
}

const ARITHMETIC_SYMBOLS = { add: '+', subtract: '−', multiply: '×', divide: '÷' } as const

/** A small label above a control (dense rows of the builder). */
export function Labeled({
  label,
  children,
  className
}: {
  label: string
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <span aria-hidden="true" className="text-ui-sm text-fg-muted">
        {label}
      </span>
      {children}
    </div>
  )
}

interface TemplateEditorProps {
  spec: ComputeSpec
  onChange: (spec: ComputeSpec) => void
  /** The row's field (the default source). */
  field: string
  target: CollectionRef
  issues: readonly BuilderIssue[]
}

/** Arguments of "Set from other fields / expression" (features/bulk-changes.md, templates). */
export function TemplateEditor({
  spec,
  onChange,
  field,
  target,
  issues
}: TemplateEditorProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const set = <K extends keyof ComputeSpec>(key: K, value: ComputeSpec[K]): void =>
    onChange({ ...spec, [key]: value })
  const source = (
    <Labeled label={t('template.source')} className="w-56">
      <FieldPicker
        value={spec.source}
        onChange={(value) => set('source', value)}
        target={target}
        ariaLabel={t('template.source')}
        placeholder={field.trim() === '' ? t('template.sameField') : field}
        invalid={!!issueAt(issues, 'source')}
      />
    </Labeled>
  )
  const fallbackOptions = FALLBACKS.map((value) => ({ value, label: t(`fallback.${value}`) }))

  let body: ReactNode = null
  switch (spec.template) {
    case 'copy':
      body = source
      break
    case 'concat':
      body = <ConcatParts spec={spec} onChange={onChange} target={target} issues={issues} />
      break
    case 'arithmetic': {
      const { arithmetic } = spec
      body = (
        <>
          <OperandInput
            label={t('arithmetic.left')}
            operand={arithmetic.left}
            onChange={(left) => set('arithmetic', { ...arithmetic, left })}
            target={target}
            invalid={!!issueAt(issues, 'left')}
          />
          <Labeled label={t('arithmetic.operator')} className="w-20">
            <NativeSelect
              ariaLabel={t('arithmetic.operator')}
              value={arithmetic.operator}
              onChange={(operator) => set('arithmetic', { ...arithmetic, operator })}
              options={ARITHMETIC_OPERATORS.map((value) => ({
                value,
                label: ARITHMETIC_SYMBOLS[value]
              }))}
            />
          </Labeled>
          <OperandInput
            label={t('arithmetic.right')}
            operand={arithmetic.right}
            onChange={(right) => set('arithmetic', { ...arithmetic, right })}
            target={target}
            invalid={!!issueAt(issues, 'right')}
          />
          <Labeled label={t('arithmetic.round')} className="w-40">
            <Input
              mono
              aria-label={t('arithmetic.round')}
              value={arithmetic.round}
              placeholder={t('arithmetic.noRounding')}
              invalid={!!issueAt(issues, 'round')}
              onChange={(event) => set('arithmetic', { ...arithmetic, round: event.target.value })}
            />
          </Labeled>
        </>
      )
      break
    }
    case 'convert': {
      const { convert } = spec
      body = (
        <>
          {source}
          <Labeled label={t('convert.to')} className="w-36">
            <NativeSelect
              ariaLabel={t('convert.to')}
              value={convert.to}
              onChange={(to) => set('convert', { ...convert, to })}
              options={CONVERT_TARGETS.map((value) => ({ value, label: CONVERT_NAMES[value] }))}
            />
          </Labeled>
          <Labeled label={t('convert.onError')} className="w-48">
            <NativeSelect
              ariaLabel={t('convert.onError')}
              value={convert.onError}
              onChange={(onError) => set('convert', { ...convert, onError })}
              options={fallbackOptions}
            />
          </Labeled>
          <Labeled label={t('convert.onNull')} className="w-48">
            <NativeSelect
              ariaLabel={t('convert.onNull')}
              value={convert.onNull}
              onChange={(onNull) => set('convert', { ...convert, onNull })}
              options={fallbackOptions}
            />
          </Labeled>
        </>
      )
      break
    }
    case 'string': {
      const string = spec.string
      const text = (
        key: 'start' | 'length' | 'find' | 'replacement' | 'delimiter',
        width: string
      ): ReactNode => (
        <Labeled label={t(`string.${key}`)} className={width}>
          <Input
            mono
            aria-label={t(`string.${key}`)}
            value={string[key]}
            invalid={!!issueAt(issues, key === 'replacement' ? 'find' : key)}
            onChange={(event) => set('string', { ...string, [key]: event.target.value })}
          />
        </Labeled>
      )
      const inputs = {
        start: text('start', 'w-24'),
        length: text('length', 'w-24'),
        find: text('find', 'w-36'),
        replacement: text('replacement', 'w-36'),
        delimiter: text('delimiter', 'w-28')
      }
      body = (
        <>
          {source}
          <Labeled label={t('template.function')} className="w-48">
            <NativeSelect
              ariaLabel={t('template.function')}
              value={string.fn}
              onChange={(fn) => set('string', { ...string, fn })}
              options={STRING_FUNCTIONS.map((value) => ({ value, label: t(`string.${value}`) }))}
            />
          </Labeled>
          {string.fn === 'substring' && (
            <>
              {inputs.start}
              {inputs.length}
            </>
          )}
          {string.fn === 'replaceAll' && (
            <>
              {inputs.find}
              {inputs.replacement}
            </>
          )}
          {string.fn === 'split' && inputs.delimiter}
        </>
      )
      break
    }
    case 'date': {
      const date = spec.date
      const input = (
        key: 'amount' | 'format' | 'timezone',
        width: string,
        placeholder?: string
      ): ReactNode => (
        <Labeled label={t(`date.${key}`)} className={width}>
          <Input
            mono
            aria-label={t(`date.${key}`)}
            value={date[key]}
            placeholder={placeholder}
            invalid={!!issueAt(issues, key === 'timezone' ? 'format' : key)}
            onChange={(event) => set('date', { ...date, [key]: event.target.value })}
          />
        </Labeled>
      )
      const amount = input('amount', 'w-24')
      const format = input('format', 'w-40', t('date.formatPlaceholder'))
      const timezone = input('timezone', 'w-40', t('date.timezonePlaceholder'))
      const unit = (
        <Labeled label={t('date.unit')} className="w-36">
          <NativeSelect
            ariaLabel={t('date.unit')}
            value={date.unit}
            onChange={(value) => set('date', { ...date, unit: value })}
            options={DATE_UNITS.map((value) => ({ value, label: t(`units.${value}`) }))}
          />
        </Labeled>
      )
      body = (
        <>
          {source}
          <Labeled label={t('template.function')} className="w-44">
            <NativeSelect
              ariaLabel={t('template.function')}
              value={date.fn}
              onChange={(fn) => set('date', { ...date, fn })}
              options={DATE_FUNCTIONS.map((value) => ({ value, label: t(`date.${value}`) }))}
            />
          </Labeled>
          {(date.fn === 'add' || date.fn === 'subtract') && (
            <>
              {amount}
              {unit}
            </>
          )}
          {date.fn === 'trunc' && unit}
          {date.fn === 'parse' && format}
          {timezone}
          {date.fn === 'parse' && (
            <Labeled label={t('date.onError')} className="w-48">
              <NativeSelect
                ariaLabel={t('date.onError')}
                value={date.onError}
                onChange={(onError) => set('date', { ...date, onError })}
                options={fallbackOptions}
              />
            </Labeled>
          )}
        </>
      )
      break
    }
    case 'conditional':
      body = <Conditions spec={spec} onChange={onChange} target={target} issues={issues} />
      break
    case 'array': {
      const array = spec.array
      body = (
        <>
          {source}
          <Labeled label={t('template.function')} className="w-48">
            <NativeSelect
              ariaLabel={t('template.function')}
              value={array.fn}
              onChange={(fn) => set('array', { ...array, fn })}
              options={ARRAY_FUNCTIONS.map((value) => ({ value, label: t(`array.${value}`) }))}
            />
          </Labeled>
          {(array.fn === 'append' || array.fn === 'remove') && (
            <Labeled label={t('row.value')} className="min-w-64 flex-1">
              <ValueInput
                value={array.value}
                onChange={(value) => set('array', { ...array, value })}
                ariaLabel={t('row.value')}
                invalid={!!issueAt(issues, 'value')}
              />
            </Labeled>
          )}
          {array.fn === 'unique' && (
            <p className="basis-full text-ui-sm text-fg-muted">{t('array.uniqueHint')}</p>
          )}
        </>
      )
      break
    }
    case 'expression':
      body = (
        <Labeled label={t('expression.label')} className="basis-full">
          <ExpressionEditor
            value={spec.expression}
            onChange={(expression) => set('expression', expression)}
            target={target}
            ariaLabel={t('expression.label')}
            placeholder={t('expression.placeholder')}
            invalid={!!issueAt(issues, 'expression')}
            minLines={3}
          />
          <span className="text-ui-sm text-fg-muted">{t('expression.hint')}</span>
        </Labeled>
      )
      break
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <Labeled label={t('template.label')} className="w-60">
          <NativeSelect<Template>
            ariaLabel={t('template.label')}
            value={spec.template}
            onChange={(template) => set('template', template)}
            options={TEMPLATES.map((value) => ({ value, label: t(`templates.${value}`) }))}
          />
        </Labeled>
        <p className="min-w-48 flex-1 pb-1.5 text-ui-sm text-fg-muted">
          {t(`templateHint.${spec.template}`)}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">{body}</div>
    </div>
  )
}

function OperandInput({
  label,
  operand,
  onChange,
  target,
  invalid
}: {
  label: string
  operand: Operand
  onChange: (operand: Operand) => void
  target: CollectionRef
  invalid: boolean
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  return (
    <Labeled label={label} className="min-w-60 flex-1">
      <div className="flex min-w-0 items-center gap-2">
        <NativeSelect
          ariaLabel={t('arithmetic.operandKind', { name: label })}
          value={operand.kind}
          onChange={(kind) => onChange({ ...operand, kind })}
          options={[
            { value: 'field', label: t('arithmetic.field') },
            { value: 'value', label: t('arithmetic.number') }
          ]}
          className="w-28 shrink-0"
        />
        {operand.kind === 'field' ? (
          <FieldPicker
            value={operand.field}
            onChange={(field) => onChange({ ...operand, field })}
            target={target}
            ariaLabel={label}
            invalid={invalid}
            className="flex-1"
          />
        ) : (
          <ValueInput
            value={operand.value}
            onChange={(value) => onChange({ ...operand, value })}
            types={NUMERIC_VALUE_TYPES}
            ariaLabel={label}
            invalid={invalid}
            className="flex-1"
          />
        )}
      </div>
    </Labeled>
  )
}

function ConcatParts({
  spec,
  onChange,
  target,
  issues
}: Omit<TemplateEditorProps, 'field'>): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const parts = spec.parts
  const setParts = (next: ComputeSpec['parts']): void => onChange({ ...spec, parts: next })
  return (
    <div className="flex basis-full flex-col gap-2">
      <ol className="flex flex-col gap-2">
        {parts.map((part, index) => {
          const label = t('concat.part', { index: index + 1 })
          return (
            <li key={index} className="flex min-w-0 items-center gap-2">
              <NativeSelect
                ariaLabel={t('concat.kind', { name: label })}
                value={part.kind}
                onChange={(kind) =>
                  setParts(parts.map((p, i) => (i === index ? { ...p, kind } : p)))
                }
                options={[
                  { value: 'field', label: t('concat.field') },
                  { value: 'text', label: t('concat.text') }
                ]}
                className="w-28 shrink-0"
              />
              {part.kind === 'field' ? (
                <FieldPicker
                  value={part.field}
                  onChange={(field) =>
                    setParts(parts.map((p, i) => (i === index ? { ...p, field } : p)))
                  }
                  target={target}
                  ariaLabel={label}
                  invalid={!!issueAt(issues, 'parts', index)}
                  className="flex-1"
                />
              ) : (
                <Input
                  mono
                  aria-label={label}
                  value={part.text}
                  placeholder={t('concat.textPlaceholder')}
                  onChange={(event) =>
                    setParts(
                      parts.map((p, i) => (i === index ? { ...p, text: event.target.value } : p))
                    )
                  }
                  className="min-w-0 flex-1 whitespace-pre"
                />
              )}
              <IconButton
                size="sm"
                label={t('concat.remove', { index: index + 1 })}
                onClick={() => setParts(parts.filter((_, i) => i !== index))}
              >
                <CloseIcon />
              </IconButton>
            </li>
          )
        })}
      </ol>
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => setParts([...parts, { kind: 'field', field: '', text: '' }])}
        >
          {t('concat.addField')}
        </Button>
        <Button
          size="sm"
          onClick={() => setParts([...parts, { kind: 'text', field: '', text: '' }])}
        >
          {t('concat.addText')}
        </Button>
      </div>
    </div>
  )
}

function OutcomeInput({
  label,
  outcome,
  onChange,
  target,
  invalid
}: {
  label: string
  outcome: Outcome
  onChange: (outcome: Outcome) => void
  target: CollectionRef
  invalid: boolean
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <NativeSelect
          ariaLabel={t('outcome.kind', { name: label })}
          value={outcome.kind}
          onChange={(kind) => onChange({ ...outcome, kind })}
          options={OUTCOME_KINDS.map((value) => ({ value, label: t(`outcome.${value}`) }))}
          className="w-44 shrink-0"
        />
        {outcome.kind === 'value' && (
          <ValueInput
            value={outcome.value}
            onChange={(value) => onChange({ ...outcome, value })}
            ariaLabel={label}
            invalid={invalid}
            className="flex-1"
          />
        )}
        {outcome.kind === 'field' && (
          <FieldPicker
            value={outcome.field}
            onChange={(field) => onChange({ ...outcome, field })}
            target={target}
            ariaLabel={label}
            invalid={invalid}
            className="flex-1"
          />
        )}
      </div>
      {outcome.kind === 'expression' && (
        <ExpressionEditor
          value={outcome.expression}
          onChange={(expression) => onChange({ ...outcome, expression })}
          target={target}
          ariaLabel={label}
          placeholder={t('expression.placeholder')}
          invalid={invalid}
        />
      )}
    </div>
  )
}

function Conditions({
  spec,
  onChange,
  target,
  issues
}: Omit<TemplateEditorProps, 'field'>): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const { cases, otherwise } = spec.conditional
  const setCases = (next: ConditionCase[]): void =>
    onChange({ ...spec, conditional: { ...spec.conditional, cases: next } })
  const setCase = (index: number, patch: Partial<ConditionCase>): void =>
    setCases(cases.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  return (
    <div className="flex basis-full flex-col gap-2">
      {cases.map((condition, index) => {
        const invalid = !!issueAt(issues, 'cases', index)
        const word = index === 0 ? t('condition.if') : t('condition.elseIf')
        return (
          <div
            key={index}
            className="flex flex-col gap-2 rounded-control border border-border bg-surface-muted/60 p-2"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="w-16 shrink-0 text-ui-sm font-medium text-fg-muted">{word}</span>
              <FieldPicker
                value={condition.field}
                onChange={(field) => setCase(index, { field })}
                target={target}
                ariaLabel={t('condition.field', { index: index + 1 })}
                invalid={invalid && condition.field.trim() === ''}
                className="w-48"
              />
              <NativeSelect
                ariaLabel={t('condition.comparison', { index: index + 1 })}
                value={condition.comparison}
                onChange={(comparison) => setCase(index, { comparison })}
                options={COMPARISONS.map((value) => ({ value, label: t(`comparison.${value}`) }))}
                className="w-40"
              />
              {!UNARY_COMPARISONS.includes(condition.comparison) && (
                <ValueInput
                  value={condition.value}
                  onChange={(value) => setCase(index, { value })}
                  ariaLabel={t('condition.value', { index: index + 1 })}
                  invalid={invalid}
                  className="min-w-56 flex-1"
                />
              )}
              <IconButton
                size="sm"
                label={t('condition.remove', { index: index + 1 })}
                onClick={() => setCases(cases.filter((_, i) => i !== index))}
                disabled={cases.length === 1}
                className="ml-auto"
              >
                <CloseIcon />
              </IconButton>
            </div>
            <div className="flex min-w-0 items-start gap-2">
              <span className="w-16 shrink-0 pt-1.5 text-ui-sm font-medium text-fg-muted">
                {t('condition.then')}
              </span>
              <OutcomeInput
                label={t('condition.thenLabel', { index: index + 1 })}
                outcome={condition.then}
                onChange={(then) => setCase(index, { then })}
                target={target}
                invalid={invalid}
              />
            </div>
          </div>
        )
      })}
      <div>
        <Button size="sm" onClick={() => setCases([...cases, emptyCase()])}>
          {t('condition.add')}
        </Button>
      </div>
      <div className="flex min-w-0 items-start gap-2 px-2">
        <span className="w-16 shrink-0 pt-1.5 text-ui-sm font-medium text-fg-muted">
          {t('condition.otherwise')}
        </span>
        <OutcomeInput
          label={t('condition.otherwise')}
          outcome={otherwise}
          onChange={(next) =>
            onChange({ ...spec, conditional: { ...spec.conditional, otherwise: next } })
          }
          target={target}
          invalid={!!issueAt(issues, 'otherwise')}
        />
      </div>
    </div>
  )
}
