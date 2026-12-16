/**
 * Shared by main (the preview) and the renderer (the change builder compiles plain operators
 * into pipeline stages with the same expressions when a change also uses expressions).
 *
 * Translates an update into aggregation stages that compute the documents as they would be
 * after the update, without writing anything (features/bulk-changes.md, "Preview").
 *
 * - An update pipeline is used as it is: its stages ($set, $unset, $project, $replaceWith…)
 *   behave the same in an aggregation. Its stages are checked by the parser beforehand, so
 *   `$out` / `$merge` can never reach the preview.
 * - Update operators are rewritten as `$set` / `$unset` stages with `$literal` values.
 *   Supported: $set, $unset, $inc, $mul, $min, $max, $rename, $currentDate (date),
 *   $push (with $each, $position ≥ 0, $slice), $addToSet (with $each), $pop, $pull (plain
 *   values, no conditions), $pullAll; $setOnInsert has no effect without upsert.
 * - Not supported (the preview says why; the change can still run): positional paths
 *   (`$`, `$[]`, `$[id]`), numeric path components (`items.0`), $bit, $currentDate with
 *   `timestamp`, $push with $sort or a negative $position, $pull with conditions or documents.
 *
 * Known limits: a dotted path through an array applies to every element in an aggregation,
 * where the server's update would fail; type errors (e.g. $inc on a string) surface as the
 * preview's error rather than as the update's.
 */
import { BULK_PREVIEW_ISSUES, type BulkPreviewIssue } from '../types/bulk'
import { isPlainObject, type ParsedUpdate } from './parse-update'

/** An aggregation stage or expression document. */
export type Document = Record<string, unknown>

export type PreviewPipelineResult =
  { ok: true; stages: Document[] } | { ok: false; issue: BulkPreviewIssue }

class Unsupported extends Error {
  constructor(readonly issue: BulkPreviewIssue) {
    super(issue.code)
  }
}

const unsupported = (code: string, detail: string): Unsupported => new Unsupported({ code, detail })

function checkPath(path: string): void {
  for (const segment of path.split('.')) {
    if (segment.startsWith('$')) throw unsupported(BULK_PREVIEW_ISSUES.positionalPath, path)
    if (/^\d+$/.test(segment)) throw unsupported(BULK_PREVIEW_ISSUES.numericPath, path)
  }
}

function fieldsOf(operator: string, value: unknown): [string, unknown][] {
  if (!isPlainObject(value)) throw unsupported(BULK_PREVIEW_ISSUES.unsupportedOperator, operator)
  const entries = Object.entries(value)
  for (const [path] of entries) checkPath(path)
  return entries
}

/** A JS number from a number or a BSON numeric wrapper (Int32, Double, Long); else null. */
function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return value
  if (typeof value === 'object' && value !== null && '_bsontype' in value) {
    const type = value._bsontype
    if (type === 'Int32' || type === 'Double' || type === 'Long') {
      return Number((value as { valueOf(): unknown }).valueOf())
    }
  }
  return null
}

function isRegex(value: unknown): boolean {
  if (value instanceof RegExp) return true
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { _bsontype?: unknown })._bsontype === 'BSONRegExp'
  )
}

const literal = (value: unknown): Document => ({ $literal: value })
const missing = (field: string): Document => ({ $eq: [{ $type: field }, 'missing'] })
/** Applies `expression` to the field when it is an array, otherwise keeps it as it is. */
const whenArray = (field: string, expression: unknown): Document => ({
  $cond: [{ $isArray: field }, expression, field]
})

function pushExpression(field: string, operator: string, value: unknown): Document {
  const base = { $ifNull: [field, []] }
  if (!isPlainObject(value) || !Object.keys(value).some((key) => key.startsWith('$'))) {
    return { $concatArrays: [base, [literal(value)]] }
  }
  const { $each: each, $position: position, $slice: slice, ...rest } = value
  const other = Object.keys(rest)[0]
  if (other !== undefined) throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, other)
  if (!Array.isArray(each)) throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, operator)
  let result: unknown
  if (position === undefined) {
    result = { $concatArrays: [base, literal(each)] }
  } else {
    const at = numberOf(position)
    if (at === null || at < 0 || !Number.isInteger(at)) {
      throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$position')
    }
    result =
      at === 0
        ? { $concatArrays: [literal(each), base] }
        : {
            $concatArrays: [
              { $slice: [base, at] },
              literal(each),
              { $slice: [base, at, { $max: [{ $size: base }, 1] }] }
            ]
          }
  }
  if (slice !== undefined) {
    const count = numberOf(slice)
    if (count === null || !Number.isInteger(count)) {
      throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$slice')
    }
    result = count === 0 ? [] : { $slice: [result, count] }
  }
  return result as Document
}

function addToSetExpression(field: string, value: unknown): Document {
  let values: unknown[] = [value]
  if (isPlainObject(value) && Object.keys(value).some((key) => key.startsWith('$'))) {
    const { $each: each, ...rest } = value
    const other = Object.keys(rest)[0]
    if (other !== undefined) throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, other)
    if (!Array.isArray(each)) {
      throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$addToSet')
    }
    values = each
  }
  return {
    $reduce: {
      input: literal(values),
      initialValue: { $ifNull: [field, []] },
      in: {
        $cond: [
          { $in: ['$$this', '$$value'] },
          '$$value',
          { $concatArrays: ['$$value', ['$$this']] }
        ]
      }
    }
  }
}

function popExpression(field: string, value: unknown): Document {
  const direction = numberOf(value)
  if (direction !== 1 && direction !== -1) {
    throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$pop')
  }
  const size = { $size: field }
  const popped =
    direction === 1 ? { $slice: [field, { $subtract: [size, 1] }] } : { $slice: [field, 1, size] }
  return whenArray(field, { $cond: [{ $lte: [size, 1] }, [], popped] })
}

function pullExpression(field: string, value: unknown): Document {
  if (isPlainObject(value) || isRegex(value)) {
    throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$pull')
  }
  return whenArray(field, { $filter: { input: field, cond: { $ne: ['$$this', literal(value)] } } })
}

function pullAllExpression(field: string, value: unknown): Document {
  if (!Array.isArray(value)) throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$pullAll')
  return whenArray(field, {
    $filter: { input: field, cond: { $not: [{ $in: ['$$this', literal(value)] }] } }
  })
}

function compareExpression(field: string, value: unknown, operator: '$lt' | '$gt'): Document {
  const v = literal(value)
  return { $cond: [missing(field), v, { $cond: [{ [operator]: [v, field] }, v, field] }] }
}

function translateOperators(update: Record<string, unknown>): Document[] {
  const set: Document = {}
  const unset: string[] = []
  for (const [operator, value] of Object.entries(update)) {
    if (operator === '$setOnInsert') {
      // Applies only when an upsert inserts a document; bulk changes never upsert.
      continue
    }
    for (const [path, argument] of fieldsOf(operator, value)) {
      const field = `$${path}`
      switch (operator) {
        case '$set':
          set[path] = literal(argument)
          break
        case '$unset':
          unset.push(path)
          break
        case '$inc':
          set[path] = { $add: [{ $ifNull: [field, 0] }, literal(argument)] }
          break
        case '$mul':
          set[path] = { $multiply: [{ $ifNull: [field, 0] }, literal(argument)] }
          break
        case '$min':
          set[path] = compareExpression(field, argument, '$lt')
          break
        case '$max':
          set[path] = compareExpression(field, argument, '$gt')
          break
        case '$currentDate':
          if (argument !== true && !(isPlainObject(argument) && argument['$type'] === 'date')) {
            throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$currentDate')
          }
          set[path] = '$$NOW'
          break
        case '$rename': {
          if (typeof argument !== 'string') {
            throw unsupported(BULK_PREVIEW_ISSUES.unsupportedModifier, '$rename')
          }
          checkPath(argument)
          set[argument] = { $cond: [missing(field), `$${argument}`, field] }
          unset.push(path)
          break
        }
        case '$push':
          set[path] = pushExpression(field, operator, argument)
          break
        case '$addToSet':
          set[path] = addToSetExpression(field, argument)
          break
        case '$pop':
          set[path] = popExpression(field, argument)
          break
        case '$pull':
          set[path] = pullExpression(field, argument)
          break
        case '$pullAll':
          set[path] = pullAllExpression(field, argument)
          break
        default:
          throw unsupported(BULK_PREVIEW_ISSUES.unsupportedOperator, operator)
      }
    }
  }
  const stages: Document[] = []
  if (Object.keys(set).length > 0) stages.push({ $set: set })
  if (unset.length > 0) stages.push({ $unset: unset })
  return stages
}

/**
 * The update operators of an update document as `$set` / `$unset` stages (same rules as the
 * preview), or why they cannot be translated.
 */
export function operatorsToStages(update: Record<string, unknown>): PreviewPipelineResult {
  try {
    return { ok: true, stages: translateOperators(update) }
  } catch (error) {
    if (error instanceof Unsupported) return { ok: false, issue: error.issue }
    throw error
  }
}

/** Aggregation stages that compute the updated documents, or why they cannot be computed. */
export function previewStages(update: ParsedUpdate): PreviewPipelineResult {
  if (update.kind === 'pipeline') return { ok: true, stages: update.value }
  return operatorsToStages(update.value)
}
