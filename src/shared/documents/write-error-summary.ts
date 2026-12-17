/**
 * Readable summaries of refused writes (features/error-states.md, "Write errors"): the
 * unique index of a duplicate key and the failed rules of a document validation. Pure: the
 * renderer translates the result, main never formats it.
 */
import { fromIpc } from '../bson-serialize'
import { formatShellValue } from '../query/shell-format'
import type { WriteErrorDetails } from '../types/write-errors'

/** One failed validation rule (a leaf of the server's `errInfo.details` tree). */
export interface ValidationFailure {
  /** Dotted property path (`address.zip`, `items.2`); empty for the document itself. */
  path: string
  /** Server operator name (`minimum`, `required`, `bsonType`, `$gt`…), untranslated. */
  operator: string
  /** Server reason (`comparison failed`, `type did not match`…), untranslated. */
  reason?: string
  /** The value that failed, in shell syntax. */
  value?: string
  /** The rule as written in the validator, in shell syntax (query validators). */
  specifiedAs?: string
  /** `required`: the missing properties. */
  missing?: string[]
  /** `additionalProperties: false`: the properties not allowed. */
  notAllowed?: string[]
}

export interface WriteErrorSummary {
  /** Duplicate key: the unique index name. */
  indexName?: string
  /** Duplicate key: the duplicated value, in shell syntax (`{ email: "a@b.c" }`). */
  keyValue?: string
  /** Validation: the failed rules (at most `MAX_VALIDATION_FAILURES`). */
  failures: ValidationFailure[]
  /** Validation: failed rules not in `failures`. */
  moreFailures: number
  /** Validation: the whole `errInfo`, in shell syntax (indented), for "Full details". */
  errInfo?: string
}

export const MAX_VALIDATION_FAILURES = 20
const MAX_DEPTH = 64

/** The index name of an E11000 message: `… index: email_1 dup key: { … }`. */
export function indexNameFromMessage(message: string): string | undefined {
  return /\bindex: (\S+) dup key\b/.exec(message)?.[1]
}

type Node = Record<string, unknown>

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function strings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.filter((item): item is string => typeof item === 'string')
  return list.length > 0 ? list : undefined
}

function join(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return value
  if (isNode(value) && typeof (value as { valueOf?: unknown }).valueOf === 'function') {
    const number = (value as { valueOf: () => unknown }).valueOf()
    return typeof number === 'number' ? number : undefined
  }
  return undefined
}

/**
 * Walks the `errInfo.details` tree of a validation failure (MongoDB 5.0+ format) and
 * returns its leaves: `$jsonSchema` rules (`schemaRulesNotSatisfied`,
 * `propertiesNotSatisfied` with the property names, `items`), query operators
 * (`clausesNotSatisfied`) and `required` / `additionalProperties` lists.
 */
export function validationFailures(errInfo: unknown): ValidationFailure[] {
  const out: ValidationFailure[] = []
  const details = isNode(errInfo) ? errInfo['details'] : undefined
  if (isNode(details)) walk(details, '', out, 0)
  return out
}

function walk(node: Node, path: string, out: ValidationFailure[], depth: number): void {
  if (depth > MAX_DEPTH) return
  const operator = text(node['operatorName']) ?? ''
  // `items` / `additionalItems`: the failing item's index, before its own `details`.
  const itemIndex = numberOf(node['itemIndex'])
  if (itemIndex !== undefined) path = join(path, String(itemIndex))
  let nested = false
  const visit = (child: unknown, childPath: string): void => {
    if (Array.isArray(child)) child.forEach((item) => visit(item, childPath))
    else if (isNode(child)) {
      nested = true
      walk(child, childPath, out, depth + 1)
    }
  }
  for (const key of ['schemaRulesNotSatisfied', 'details']) visit(node[key], path)
  for (const clause of asArray(node['clausesNotSatisfied'])) {
    if (isNode(clause)) visit(clause['details'], path)
  }
  for (const property of asArray(node['propertiesNotSatisfied'])) {
    if (!isNode(property)) continue
    visit(property['details'], join(path, text(property['propertyName']) ?? '?'))
  }
  for (const pattern of asArray(node['patternPropertiesNotSatisfied'])) {
    if (!isNode(pattern)) continue
    visit(pattern['details'], join(path, text(pattern['propertyName']) ?? '?'))
  }
  const missing = strings(node['missingProperties'])
  const notAllowed = strings(node['additionalProperties'])
  if (nested && !missing && !notAllowed) return
  const failure: ValidationFailure = { path, operator }
  const reason = text(node['reason'])
  if (reason) failure.reason = reason
  if ('consideredValue' in node) failure.value = formatShellValue(node['consideredValue'])
  if (path === '' && 'specifiedAs' in node && !missing && !notAllowed) {
    failure.specifiedAs = formatShellValue(node['specifiedAs'])
  }
  if (missing) failure.missing = missing
  if (notAllowed) failure.notAllowed = notAllowed
  out.push(failure)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function decode(payload: WriteErrorDetails[keyof WriteErrorDetails]): unknown {
  if (payload === undefined || typeof payload === 'string') return undefined
  try {
    return fromIpc(payload)
  } catch {
    return undefined
  }
}

/** The summary of the details of a refused write; null when there is nothing to show. */
export function summarizeWriteError(
  details: WriteErrorDetails | undefined
): WriteErrorSummary | null {
  if (!details) return null
  const summary: WriteErrorSummary = { failures: [], moreFailures: 0 }
  if (details.indexName) summary.indexName = details.indexName
  const keyValue = decode(details.keyValue)
  if (isNode(keyValue)) summary.keyValue = formatShellValue(keyValue)
  const errInfo = decode(details.errInfo)
  if (isNode(errInfo)) {
    const failures = validationFailures(errInfo)
    summary.failures = failures.slice(0, MAX_VALIDATION_FAILURES)
    summary.moreFailures = Math.max(0, failures.length - MAX_VALIDATION_FAILURES)
    summary.errInfo = formatShellValue(errInfo, 2)
  }
  const empty =
    summary.indexName === undefined &&
    summary.keyValue === undefined &&
    summary.errInfo === undefined
  return empty ? null : summary
}

/** True for a value that looks like `WriteErrorDetails` (renderer side, untrusted shape). */
export function isWriteErrorDetails(value: unknown): value is WriteErrorDetails {
  if (!isNode(value)) return false
  const { indexName } = value
  return indexName === undefined || typeof indexName === 'string'
}

/** The write details carried by an error (IPC error or write error), if any. */
export function writeDetailsOf(error: unknown): WriteErrorDetails | undefined {
  if (!isNode(error)) return undefined
  const details = error['details']
  return isWriteErrorDetails(details) ? details : undefined
}
