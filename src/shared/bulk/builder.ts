/**
 * The change builder of a bulk update (features/bulk-changes.md, "Changes"): a list of
 * change rows (field, operation, arguments) compiled into the update that `updateMany` runs.
 *
 * - Rows that only use plain operators ($set, $inc, $rename…) compile to an update
 *   **document**.
 * - As soon as one row computes its value from the document's own values (a template or a
 *   free aggregation expression), the whole change compiles to an update **pipeline**: one
 *   `$set` stage with every computed value (plain operators are translated with the same
 *   expressions as the preview, `operator-stages.ts`), then one `$unset` stage. Every row
 *   therefore sees the document as it was before the change, exactly as with an update
 *   document.
 *
 * Rows keep their arguments as text (like the fields of the document editor), so the model
 * is plain data: values are parsed only when compiling, with the document editor's typed
 * value parser or, for shell values and expressions, with `ejson-shell-parser` (never
 * evaluated).
 *
 * `rowsFromUpdate` goes the other way (Code mode → builder) for the updates the builder can
 * represent.
 */
import {
  editableTypeOf,
  formatEditableValue,
  parseEditableValue,
  type EditableType
} from '../documents/typed-values'
import { formatShellValue, quoteShellString } from '../query/shell-format'
import { operatorsToStages, type Document } from './operator-stages'
import { isPlainObject, parseShellValueText, type ParsedUpdate } from './parse-update'

// ----- model ---------------------------------------------------------------------------------

/** Types of a typed value: the document editor's scalar types, plus any value in shell syntax. */
export const VALUE_TYPES = [
  'string',
  'int32',
  'int64',
  'double',
  'decimal128',
  'boolean',
  'date',
  'objectId',
  'null',
  'shell'
] as const
export type ValueType = (typeof VALUE_TYPES)[number]

export const NUMERIC_VALUE_TYPES: readonly ValueType[] = ['int32', 'int64', 'double', 'decimal128']

/** A typed value as edited: the type and the text of the value field. */
export interface BuilderValue {
  type: ValueType
  text: string
}

/** Operations of a row. MongoDB operator names are shown next to them, untranslated. */
export const CHANGE_OPS = [
  'set',
  'compute',
  'inc',
  'mul',
  'min',
  'max',
  'rename',
  'unset',
  'currentDate',
  'push',
  'addToSet',
  'pull'
] as const
export type ChangeOp = (typeof CHANGE_OPS)[number]

/** Operations whose argument is a typed value. */
export const VALUE_OPS: readonly ChangeOp[] = [
  'set',
  'inc',
  'mul',
  'min',
  'max',
  'push',
  'addToSet',
  'pull'
]

/** The update operator of each plain operation. */
export const OPERATOR_OF: Readonly<Record<Exclude<ChangeOp, 'compute'>, string>> = {
  set: '$set',
  inc: '$inc',
  mul: '$mul',
  min: '$min',
  max: '$max',
  rename: '$rename',
  unset: '$unset',
  currentDate: '$currentDate',
  push: '$push',
  addToSet: '$addToSet',
  pull: '$pull'
}

/** Templates of "Set from other fields / expression". */
export const TEMPLATES = [
  'copy',
  'concat',
  'arithmetic',
  'convert',
  'string',
  'date',
  'conditional',
  'array',
  'expression'
] as const
export type Template = (typeof TEMPLATES)[number]

export const ARITHMETIC_OPERATORS = ['add', 'subtract', 'multiply', 'divide'] as const
export type ArithmeticOperator = (typeof ARITHMETIC_OPERATORS)[number]

/** `$convert` targets (the `to` names of the server). */
export const CONVERT_TARGETS = [
  'int',
  'long',
  'double',
  'decimal',
  'string',
  'date',
  'objectId',
  'bool'
] as const
export type ConvertTarget = (typeof CONVERT_TARGETS)[number]

/** What a conversion gives when it fails or the input is null / missing. */
export const FALLBACKS = ['error', 'null', 'keep', 'remove'] as const
export type Fallback = (typeof FALLBACKS)[number]

export const STRING_FUNCTIONS = [
  'upper',
  'lower',
  'trim',
  'substring',
  'replaceAll',
  'split'
] as const
export type StringFunction = (typeof STRING_FUNCTIONS)[number]

export const DATE_FUNCTIONS = ['add', 'subtract', 'trunc', 'parse'] as const
export type DateFunction = (typeof DATE_FUNCTIONS)[number]

export const DATE_UNITS = [
  'year',
  'quarter',
  'month',
  'week',
  'day',
  'hour',
  'minute',
  'second',
  'millisecond'
] as const
export type DateUnit = (typeof DATE_UNITS)[number]

export const COMPARISONS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'exists', 'missing'] as const
export type Comparison = (typeof COMPARISONS)[number]

/** Comparisons that take no value. */
export const UNARY_COMPARISONS: readonly Comparison[] = ['exists', 'missing']

export const OUTCOME_KINDS = ['value', 'field', 'expression', 'keep', 'remove'] as const
export type OutcomeKind = (typeof OUTCOME_KINDS)[number]

export const ARRAY_FUNCTIONS = ['append', 'remove', 'unique', 'size'] as const
export type ArrayFunction = (typeof ARRAY_FUNCTIONS)[number]

/** A field or a constant (arithmetic operands). */
export interface Operand {
  kind: 'field' | 'value'
  field: string
  value: BuilderValue
}

export interface ConcatPart {
  kind: 'field' | 'text'
  field: string
  text: string
}

/** The result of a conditional branch. */
export interface Outcome {
  kind: OutcomeKind
  value: BuilderValue
  field: string
  expression: string
}

export interface ConditionCase {
  field: string
  comparison: Comparison
  value: BuilderValue
  then: Outcome
}

/** Arguments of every template (only those of the chosen template are used). */
export interface ComputeSpec {
  template: Template
  /** Field read by copy / convert / string / date / array (empty: the row's own field). */
  source: string
  parts: ConcatPart[]
  arithmetic: {
    left: Operand
    operator: ArithmeticOperator
    right: Operand
    /** Decimal places to round the result to; empty = no rounding. */
    round: string
  }
  convert: { to: ConvertTarget; onError: Fallback; onNull: Fallback }
  string: {
    fn: StringFunction
    start: string
    length: string
    find: string
    replacement: string
    delimiter: string
  }
  date: {
    fn: DateFunction
    amount: string
    unit: DateUnit
    /** `$dateFromString` format (empty: the server's default ISO formats). */
    format: string
    /** Olson time zone or UTC offset (empty: UTC). */
    timezone: string
    /** parse: what a string that does not parse gives. */
    onError: Fallback
  }
  conditional: { cases: ConditionCase[]; otherwise: Outcome }
  array: { fn: ArrayFunction; value: BuilderValue }
  /** Free aggregation expression in shell syntax. */
  expression: string
}

export interface ChangeRow {
  id: string
  /** Dotted path of the field changed. */
  field: string
  op: ChangeOp
  /** Argument of the VALUE_OPS. */
  value: BuilderValue
  /** rename: the new path. */
  newName: string
  compute: ComputeSpec
}

// ----- factories -----------------------------------------------------------------------------

export function emptyValue(type: ValueType = 'string'): BuilderValue {
  return { type, text: '' }
}

export function emptyOutcome(kind: OutcomeKind = 'value'): Outcome {
  return { kind, value: emptyValue(), field: '', expression: '' }
}

export function emptyCase(): ConditionCase {
  return { field: '', comparison: 'eq', value: emptyValue(), then: emptyOutcome() }
}

export function emptyCompute(template: Template = 'copy'): ComputeSpec {
  return {
    template,
    source: '',
    parts: [
      { kind: 'field', field: '', text: '' },
      { kind: 'text', field: '', text: ' ' }
    ],
    arithmetic: {
      left: { kind: 'field', field: '', value: emptyValue('int32') },
      operator: 'add',
      right: { kind: 'value', field: '', value: emptyValue('int32') },
      round: ''
    },
    convert: { to: 'int', onError: 'error', onNull: 'null' },
    string: { fn: 'upper', start: '0', length: '1', find: '', replacement: '', delimiter: ',' },
    date: {
      fn: 'add',
      amount: '1',
      unit: 'day',
      format: '',
      timezone: '',
      onError: 'error'
    },
    conditional: { cases: [emptyCase()], otherwise: emptyOutcome('keep') },
    array: { fn: 'append', value: emptyValue() },
    expression: ''
  }
}

export function newRow(id: string, op: ChangeOp = 'set', field = ''): ChangeRow {
  return {
    id,
    field,
    op,
    value: emptyValue(op === 'inc' || op === 'mul' ? 'int32' : 'string'),
    newName: '',
    compute: emptyCompute()
  }
}

// ----- issues --------------------------------------------------------------------------------

/** Where an issue is (so the UI can mark the control). */
export type IssuePart =
  | 'field'
  | 'value'
  | 'newName'
  | 'source'
  | 'parts'
  | 'left'
  | 'right'
  | 'round'
  | 'start'
  | 'length'
  | 'find'
  | 'delimiter'
  | 'amount'
  | 'format'
  | 'cases'
  | 'otherwise'
  | 'expression'
  | 'row'

export interface BuilderIssue {
  /** Row id; '' for issues of the whole change (no rows). */
  rowId: string
  part: IssuePart
  /** Index of the concat part / condition case, when the part is a list. */
  index?: number
  /** Full i18n key (`bulk:builder.errors.*`, `documentEditor:invalid.*`, `errors:query.*`). */
  code: string
  values?: Record<string, string | number>
  /** Parse errors of shell texts: position in the text. */
  position?: { line: number; column: number }
}

export const BUILDER_ERRORS = {
  noChanges: 'bulk:builder.errors.noChanges',
  fieldRequired: 'bulk:builder.errors.fieldRequired',
  fieldInvalid: 'bulk:builder.errors.fieldInvalid',
  idImmutable: 'bulk:builder.errors.idImmutable',
  conflict: 'bulk:builder.errors.conflict',
  numberRequired: 'bulk:builder.errors.numberRequired',
  integerRequired: 'bulk:builder.errors.integerRequired',
  textRequired: 'bulk:builder.errors.textRequired',
  expressionRequired: 'bulk:builder.errors.expressionRequired',
  notSingleValue: 'bulk:builder.errors.notSingleValue',
  renameSame: 'bulk:builder.errors.renameSame',
  pipelinePath: 'bulk:builder.errors.pipelinePath',
  pipelineOperator: 'bulk:builder.errors.pipelineOperator'
} as const

class IssueError extends Error {
  constructor(readonly issue: Omit<BuilderIssue, 'rowId'>) {
    super(issue.code)
  }
}

function issue(
  part: IssuePart,
  code: string,
  extra: Partial<Omit<BuilderIssue, 'rowId' | 'part' | 'code'>> = {}
): IssueError {
  return new IssueError({ part, code, ...extra })
}

// ----- values and paths ----------------------------------------------------------------------

/** Parses a typed value; throws an issue on `part` when it is invalid. */
export function parseValue(value: BuilderValue, part: IssuePart, index?: number): unknown {
  const at = index === undefined ? {} : { index }
  if (value.type === 'shell') {
    if (value.text.trim() === '') throw issue(part, BUILDER_ERRORS.textRequired, at)
    const parsed = parseShellValueText(value.text, BUILDER_ERRORS.notSingleValue)
    if (!parsed.ok) {
      throw issue(part, parsed.error.code, {
        ...at,
        ...(parsed.error.position ? { position: parsed.error.position } : {})
      })
    }
    return parsed.value
  }
  const result = parseEditableValue(value.text, value.type)
  if (!result.ok) {
    throw issue(part, result.code, { ...at, ...(result.values ? { values: result.values } : {}) })
  }
  return result.value
}

/** Parses an aggregation expression in shell syntax. */
function parseExpression(text: string, part: IssuePart, index?: number): unknown {
  const at = index === undefined ? {} : { index }
  if (text.trim() === '') throw issue(part, BUILDER_ERRORS.expressionRequired, at)
  const parsed = parseShellValueText(text, BUILDER_ERRORS.notSingleValue)
  if (!parsed.ok) {
    throw issue(part, parsed.error.code, {
      ...at,
      ...(parsed.error.position ? { position: parsed.error.position } : {})
    })
  }
  return parsed.value
}

/** Why a field path cannot be used, or null. Positional paths are allowed (operators only). */
export function pathProblem(path: string): string | null {
  const trimmed = path.trim()
  if (trimmed === '') return BUILDER_ERRORS.fieldRequired
  const segments = trimmed.split('.')
  if (segments.some((segment) => segment === '')) return BUILDER_ERRORS.fieldInvalid
  if ((segments[0] ?? '').startsWith('$')) return BUILDER_ERRORS.fieldInvalid
  if (segments[0] === '_id') return BUILDER_ERRORS.idImmutable
  return null
}

function checkPath(path: string, part: IssuePart, index?: number): string {
  const problem = pathProblem(path)
  // Reading `_id` is fine: only changing it is not.
  if (
    problem &&
    !(problem === BUILDER_ERRORS.idImmutable && part !== 'field' && part !== 'newName')
  ) {
    throw issue(part, problem, index === undefined ? {} : { index })
  }
  return path.trim()
}

/** `$path` reference of an aggregation expression. */
const ref = (path: string): string => `$${path}`
const literal = (value: unknown): Document => ({ $literal: value })

function integer(text: string, part: IssuePart): number {
  const trimmed = text.trim()
  if (!/^[+-]?\d+$/.test(trimmed)) throw issue(part, BUILDER_ERRORS.integerRequired)
  const n = Number(trimmed)
  if (!Number.isSafeInteger(n)) throw issue(part, BUILDER_ERRORS.integerRequired)
  return n
}

// ----- templates -----------------------------------------------------------------------------

function fallbackValue(fallback: Fallback, target: string): unknown {
  switch (fallback) {
    case 'null':
      return null
    case 'keep':
      return ref(target)
    case 'remove':
      return '$$REMOVE'
    case 'error':
      return undefined
  }
}

const CONVERT_SHORTHAND: Readonly<Record<ConvertTarget, string>> = {
  int: '$toInt',
  long: '$toLong',
  double: '$toDouble',
  decimal: '$toDecimal',
  string: '$toString',
  date: '$toDate',
  objectId: '$toObjectId',
  bool: '$toBool'
}

function outcomeExpression(
  outcome: Outcome,
  target: string,
  part: IssuePart,
  index?: number
): unknown {
  switch (outcome.kind) {
    case 'value':
      return literal(parseValue(outcome.value, part, index))
    case 'field':
      return ref(checkPath(outcome.field, part, index))
    case 'expression':
      return parseExpression(outcome.expression, part, index)
    case 'keep':
      return ref(target)
    case 'remove':
      return '$$REMOVE'
  }
}

function conditionExpression(condition: ConditionCase, index: number): unknown {
  const field = ref(checkPath(condition.field, 'cases', index))
  switch (condition.comparison) {
    case 'exists':
      return { $ne: [{ $type: field }, 'missing'] }
    case 'missing':
      return { $eq: [{ $type: field }, 'missing'] }
    default:
      return {
        [`$${condition.comparison}`]: [field, literal(parseValue(condition.value, 'cases', index))]
      }
  }
}

function operandExpression(operand: Operand, part: IssuePart): unknown {
  if (operand.kind === 'field') return ref(checkPath(operand.field, part))
  if (!NUMERIC_VALUE_TYPES.includes(operand.value.type)) {
    throw issue(part, BUILDER_ERRORS.numberRequired)
  }
  return parseValue(operand.value, part)
}

const ARITHMETIC: Readonly<Record<ArithmeticOperator, string>> = {
  add: '$add',
  subtract: '$subtract',
  multiply: '$multiply',
  divide: '$divide'
}

function stringExpression(spec: ComputeSpec['string'], source: string): unknown {
  switch (spec.fn) {
    case 'upper':
      return { $toUpper: source }
    case 'lower':
      return { $toLower: source }
    case 'trim':
      return { $trim: { input: source } }
    case 'substring':
      return { $substrCP: [source, integer(spec.start, 'start'), integer(spec.length, 'length')] }
    case 'replaceAll':
      if (spec.find === '') throw issue('find', BUILDER_ERRORS.textRequired)
      return {
        $replaceAll: {
          input: source,
          find: literal(spec.find),
          replacement: literal(spec.replacement)
        }
      }
    case 'split':
      if (spec.delimiter === '') throw issue('delimiter', BUILDER_ERRORS.textRequired)
      return { $split: [source, literal(spec.delimiter)] }
  }
}

function dateExpression(spec: ComputeSpec['date'], source: string, target: string): unknown {
  const timezone = spec.timezone.trim() === '' ? {} : { timezone: spec.timezone.trim() }
  switch (spec.fn) {
    case 'add':
    case 'subtract':
      return {
        [spec.fn === 'add' ? '$dateAdd' : '$dateSubtract']: {
          startDate: source,
          unit: spec.unit,
          amount: integer(spec.amount, 'amount'),
          ...timezone
        }
      }
    case 'trunc':
      return { $dateTrunc: { date: source, unit: spec.unit, ...timezone } }
    case 'parse': {
      const onError = fallbackValue(spec.onError, target)
      return {
        $dateFromString: {
          dateString: source,
          ...(spec.format.trim() === '' ? {} : { format: spec.format.trim() }),
          ...timezone,
          ...(onError === undefined ? {} : { onError })
        }
      }
    }
  }
}

function arrayExpression(spec: ComputeSpec['array'], source: string): unknown {
  const array = { $ifNull: [source, []] }
  switch (spec.fn) {
    case 'append':
      return { $concatArrays: [array, [literal(parseValue(spec.value, 'value'))]] }
    case 'remove':
      return {
        $filter: {
          input: array,
          cond: { $ne: ['$$this', literal(parseValue(spec.value, 'value'))] }
        }
      }
    case 'unique':
      return { $setUnion: [array] }
    case 'size':
      return { $size: array }
  }
}

/** The aggregation expression computed by a template, for the row's field `target`. */
export function templateExpression(spec: ComputeSpec, target: string): unknown {
  const source = (): string =>
    ref(spec.source.trim() === '' ? target : checkPath(spec.source, 'source'))
  switch (spec.template) {
    case 'copy':
      if (spec.source.trim() === '') throw issue('source', BUILDER_ERRORS.fieldRequired)
      return source()
    case 'concat': {
      if (spec.parts.length === 0) throw issue('parts', BUILDER_ERRORS.textRequired)
      return {
        $concat: spec.parts.map((part, index) =>
          part.kind === 'text'
            ? literal(part.text)
            : { $ifNull: [{ $toString: ref(checkPath(part.field, 'parts', index)) }, ''] }
        )
      }
    }
    case 'arithmetic': {
      const { left, right, operator, round } = spec.arithmetic
      const result = {
        [ARITHMETIC[operator]]: [operandExpression(left, 'left'), operandExpression(right, 'right')]
      }
      return round.trim() === '' ? result : { $round: [result, integer(round, 'round')] }
    }
    case 'convert': {
      const { to, onError, onNull } = spec.convert
      if (onError === 'error' && onNull === 'error') return { [CONVERT_SHORTHAND[to]]: source() }
      const error = fallbackValue(onError, target)
      const nullValue = fallbackValue(onNull, target)
      return {
        $convert: {
          input: source(),
          to,
          ...(error === undefined ? {} : { onError: error }),
          ...(nullValue === undefined ? {} : { onNull: nullValue })
        }
      }
    }
    case 'string':
      return stringExpression(spec.string, source())
    case 'date':
      return dateExpression(spec.date, source(), target)
    case 'conditional': {
      const { cases, otherwise } = spec.conditional
      if (cases.length === 0) throw issue('cases', BUILDER_ERRORS.expressionRequired)
      const elseValue = outcomeExpression(otherwise, target, 'otherwise')
      const branches = cases.map((condition, index) => ({
        case: conditionExpression(condition, index),
        then: outcomeExpression(condition.then, target, 'cases', index)
      }))
      const [only] = branches
      if (branches.length === 1 && only) {
        return { $cond: { if: only.case, then: only.then, else: elseValue } }
      }
      return { $switch: { branches, default: elseValue } }
    }
    case 'array':
      return arrayExpression(spec.array, source())
    case 'expression':
      return parseExpression(spec.expression, 'expression')
  }
}

// ----- compilation ---------------------------------------------------------------------------

export interface CompiledUpdate {
  kind: 'operators' | 'pipeline'
  value: Document | Document[]
  /** The update in shell syntax, indented (sent to main, shown in the Code panel). */
  text: string
}

export type CompileResult =
  { ok: true; update: CompiledUpdate } | { ok: false; issues: BuilderIssue[] }

/** Paths written by a row (both names of a rename). */
function targetsOf(row: ChangeRow): string[] {
  const field = row.field.trim()
  return row.op === 'rename' ? [field, row.newName.trim()] : [field]
}

function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
}

/** The plain operator and argument of a row (not `compute`). */
function operatorArgument(row: ChangeRow): unknown {
  switch (row.op) {
    case 'rename': {
      const name = checkPath(row.newName, 'newName')
      if (name === row.field.trim()) throw issue('newName', BUILDER_ERRORS.renameSame)
      return name
    }
    case 'unset':
      return ''
    case 'currentDate':
      return true
    case 'inc':
    case 'mul':
      if (!NUMERIC_VALUE_TYPES.includes(row.value.type)) {
        throw issue('value', BUILDER_ERRORS.numberRequired)
      }
      return parseValue(row.value, 'value')
    default:
      return parseValue(row.value, 'value')
  }
}

/** Compiles the rows; every problem is reported (one per row at most). */
export function compileChanges(rows: readonly ChangeRow[]): CompileResult {
  if (rows.length === 0)
    return { ok: false, issues: [{ rowId: '', part: 'row', code: BUILDER_ERRORS.noChanges }] }
  const issues: BuilderIssue[] = []
  const operators: Record<string, Record<string, unknown>> = {}
  const computed: { row: ChangeRow; expression: unknown }[] = []
  const written: { path: string; rowId: string }[] = []

  for (const row of rows) {
    try {
      const field = checkPath(row.field, 'field')
      for (const target of targetsOf(row)) {
        const other = written.find((entry) => target !== '' && overlaps(entry.path, target))
        if (other) {
          throw issue(
            row.op === 'rename' && target !== field ? 'newName' : 'field',
            BUILDER_ERRORS.conflict,
            {
              values: { other: other.path }
            }
          )
        }
      }
      if (row.op === 'compute') {
        computed.push({ row, expression: templateExpression(row.compute, field) })
      } else {
        const operator = OPERATOR_OF[row.op]
        const argument = operatorArgument(row)
        operators[operator] = { ...(operators[operator] ?? {}), [field]: argument }
      }
      for (const target of targetsOf(row)) written.push({ path: target, rowId: row.id })
    } catch (error) {
      if (!(error instanceof IssueError)) throw error
      issues.push({ rowId: row.id, ...error.issue })
    }
  }
  if (issues.length > 0) return { ok: false, issues }

  if (computed.length === 0) {
    return {
      ok: true,
      update: { kind: 'operators', value: operators, text: formatShellValue(operators, 2) }
    }
  }

  const translated = operatorsToStages(operators)
  if (!translated.ok) {
    // A plain row the pipeline form cannot express (positional path, numeric path…).
    const detail = translated.issue.detail ?? ''
    const culprit = rows.find(
      (row) =>
        row.op !== 'compute' && (row.field.trim() === detail || OPERATOR_OF[row.op] === detail)
    )
    const code =
      detail.startsWith('$') && !detail.includes('.')
        ? BUILDER_ERRORS.pipelineOperator
        : BUILDER_ERRORS.pipelinePath
    return {
      ok: false,
      issues: [{ rowId: culprit?.id ?? '', part: 'field', code, values: { detail } }]
    }
  }
  const set: Document = {}
  let unset: string[] = []
  for (const stage of translated.stages) {
    if ('$set' in stage) Object.assign(set, stage['$set'] as Document)
    if ('$unset' in stage) unset = stage['$unset'] as string[]
  }
  // Conflicting paths were refused above: computed fields never overlap the translated ones.
  for (const { row, expression } of computed) set[row.field.trim()] = expression
  const pipeline: Document[] = []
  if (Object.keys(set).length > 0) pipeline.push({ $set: set })
  if (unset.length > 0) pipeline.push({ $unset: unset })
  return {
    ok: true,
    update: { kind: 'pipeline', value: pipeline, text: formatShellValue(pipeline, 2) }
  }
}

// ----- shell code ----------------------------------------------------------------------------

/**
 * The whole change as mongosh code, e.g. `db.getCollection("orders").updateMany(\n  { … },\n
 * { $set: … }\n)` (Code panel, "Open in SmartShell", query history).
 */
export function bulkShellCode(
  kind: 'update' | 'delete',
  collection: string,
  filterText: string,
  updateText?: string
): string {
  const filter = filterText.trim() === '' ? '{}' : filterText.trim()
  const indent = (text: string): string => text.split('\n').join('\n  ')
  const args = kind === 'update' ? [filter, updateText?.trim() ?? '{}'] : [filter]
  const method = kind === 'update' ? 'updateMany' : 'deleteMany'
  return `db.getCollection(${quoteShellString(collection)}).${method}(\n  ${args.map(indent).join(',\n  ')}\n)`
}

// ----- decompilation (Code mode → builder) ---------------------------------------------------

/** Why an update cannot be shown in the builder (i18n key of `bulk`, with the culprit). */
export interface NotRepresentable {
  code: string
  detail?: string
}

export const NOT_REPRESENTABLE = {
  operator: 'bulk:builder.notRepresentable.operator',
  modifier: 'bulk:builder.notRepresentable.modifier',
  stage: 'bulk:builder.notRepresentable.stage',
  stages: 'bulk:builder.notRepresentable.stages',
  path: 'bulk:builder.notRepresentable.path'
} as const

export type RowsResult = { ok: true; rows: ChangeRow[] } | { ok: false; reason: NotRepresentable }

/** A typed value for a decoded BSON value: a scalar type when possible, else shell syntax. */
export function valueOf(value: unknown): BuilderValue {
  const type: EditableType | null = editableTypeOf(value)
  if (type !== null && (VALUE_TYPES as readonly string[]).includes(type)) {
    return {
      type: type as ValueType,
      text: type === 'null' ? '' : formatEditableValue(value, type)
    }
  }
  return { type: 'shell', text: formatShellValue(value) }
}

function hasModifiers(value: unknown): boolean {
  return isPlainObject(value) && Object.keys(value).some((key) => key.startsWith('$'))
}

class NotRepresentableError extends Error {
  constructor(readonly reason: NotRepresentable) {
    super(reason.code)
  }
}

function notRepresentable(code: string, detail?: string): NotRepresentableError {
  return new NotRepresentableError(detail === undefined ? { code } : { code, detail })
}

const OP_OF_OPERATOR = new Map<string, Exclude<ChangeOp, 'compute'>>(
  Object.entries(OPERATOR_OF).map(([op, operator]) => [
    operator,
    op as Exclude<ChangeOp, 'compute'>
  ])
)

function rowsFromOperators(update: Record<string, unknown>, newId: () => string): ChangeRow[] {
  const rows: ChangeRow[] = []
  for (const [operator, fields] of Object.entries(update)) {
    const op = OP_OF_OPERATOR.get(operator)
    if (!op || !isPlainObject(fields)) throw notRepresentable(NOT_REPRESENTABLE.operator, operator)
    for (const [path, argument] of Object.entries(fields)) {
      if (pathProblem(path) === BUILDER_ERRORS.fieldInvalid) {
        throw notRepresentable(NOT_REPRESENTABLE.path, path)
      }
      const row = newRow(newId(), op, path)
      switch (op) {
        case 'rename':
          if (typeof argument !== 'string')
            throw notRepresentable(NOT_REPRESENTABLE.modifier, operator)
          row.newName = argument
          break
        case 'unset':
          break
        case 'currentDate':
          if (argument !== true && !(isPlainObject(argument) && argument['$type'] === 'date')) {
            throw notRepresentable(NOT_REPRESENTABLE.modifier, operator)
          }
          break
        case 'push':
        case 'addToSet':
        case 'pull':
          if (hasModifiers(argument)) throw notRepresentable(NOT_REPRESENTABLE.modifier, operator)
          row.value = valueOf(argument)
          break
        default:
          row.value = valueOf(argument)
      }
      rows.push(row)
    }
  }
  return rows
}

function isLiteral(value: unknown): value is { $literal: unknown } {
  return isPlainObject(value) && Object.keys(value).length === 1 && '$literal' in value
}

function rowsFromPipeline(stages: Record<string, unknown>[], newId: () => string): ChangeRow[] {
  const rows: ChangeRow[] = []
  let seenSet = false
  let seenUnset = false
  for (const stage of stages) {
    const [name] = Object.keys(stage)
    const body = name === undefined ? undefined : stage[name]
    if (
      (name === '$set' || name === '$addFields') &&
      isPlainObject(body) &&
      !seenSet &&
      !seenUnset
    ) {
      seenSet = true
      for (const [path, expression] of Object.entries(body)) {
        if (pathProblem(path) === BUILDER_ERRORS.fieldInvalid) {
          throw notRepresentable(NOT_REPRESENTABLE.path, path)
        }
        if (isLiteral(expression)) {
          const row = newRow(newId(), 'set', path)
          row.value = valueOf(expression.$literal)
          rows.push(row)
        } else if (expression === '$$NOW') {
          rows.push(newRow(newId(), 'currentDate', path))
        } else if (
          typeof expression === 'string' &&
          /^\$[^$]/.test(expression) &&
          pathProblem(expression.slice(1)) !== BUILDER_ERRORS.fieldInvalid
        ) {
          const row = newRow(newId(), 'compute', path)
          row.compute = { ...emptyCompute('copy'), source: expression.slice(1) }
          rows.push(row)
        } else if (
          typeof expression === 'string' ||
          typeof expression === 'boolean' ||
          typeof expression === 'number' ||
          expression === null ||
          (typeof expression === 'object' &&
            !isPlainObject(expression) &&
            !Array.isArray(expression))
        ) {
          // A constant (not a `$` reference): a plain value.
          const row = newRow(newId(), 'set', path)
          row.value = valueOf(expression)
          rows.push(row)
        } else {
          const row = newRow(newId(), 'compute', path)
          row.compute = {
            ...emptyCompute('expression'),
            expression: formatShellValue(expression, 2)
          }
          rows.push(row)
        }
      }
    } else if (name === '$unset' && !seenUnset) {
      seenUnset = true
      const paths = typeof body === 'string' ? [body] : body
      if (!Array.isArray(paths) || !paths.every((path) => typeof path === 'string')) {
        throw notRepresentable(NOT_REPRESENTABLE.stage, name)
      }
      for (const path of paths) rows.push(newRow(newId(), 'unset', path))
    } else if (name === '$set' || name === '$addFields' || name === '$unset') {
      throw notRepresentable(NOT_REPRESENTABLE.stages)
    } else {
      throw notRepresentable(NOT_REPRESENTABLE.stage, name ?? '')
    }
  }
  return rows
}

/**
 * The builder rows of an update written in Code mode, or why it cannot be shown in the
 * builder (an operator or modifier the builder has no row for, stages other than one `$set`
 * followed by one `$unset`…). `newId` gives the ids of the new rows.
 */
export function rowsFromUpdate(update: ParsedUpdate, newId: () => string): RowsResult {
  try {
    const rows =
      update.kind === 'operators'
        ? rowsFromOperators(update.value, newId)
        : rowsFromPipeline(update.value, newId)
    return { ok: true, rows }
  } catch (error) {
    if (error instanceof NotRepresentableError) return { ok: false, reason: error.reason }
    throw error
  }
}
