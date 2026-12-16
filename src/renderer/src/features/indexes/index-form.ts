/**
 * The *Create index* form (features/indexes.md): validation, the request sent to main and
 * the `createIndex` preview in shell syntax. Pure functions, unit-tested. Keys and partial
 * filters are parsed with the shell parser (never evaluated as code).
 */
import { toIpc } from '@shared/bson-serialize'
import { parseShellField } from '@shared/query/parse-shell'
import { formatShellValue, quoteShellString } from '@shared/query/shell-format'
import type { CollectionRef } from '@shared/types/explorer'
import type { ParseErrorPosition } from '@shared/types/query'
import {
  MAX_EXPIRE_AFTER_SECONDS,
  MAX_INDEX_NAME_LENGTH,
  type CreateIndexRequest
} from '@shared/types/indexes'

export interface IndexFormValues {
  /** Key document in shell syntax, e.g. `{ status: 1, date: -1 }`. */
  keys: string
  /** Empty: the server's default name. */
  name: string
  unique: boolean
  sparse: boolean
  hidden: boolean
  /** TTL in seconds; empty for none. */
  ttl: string
  /** Partial filter in shell syntax; empty for none. */
  partialFilter: string
}

export const EMPTY_INDEX_FORM: IndexFormValues = {
  keys: '',
  name: '',
  unique: false,
  sparse: false,
  hidden: false,
  ttl: '',
  partialFilter: ''
}

/** Index types written as strings in a key document. Not translated (MongoDB names). */
export const INDEX_KEY_TYPES = ['text', '2d', '2dsphere', 'hashed'] as const

/** An i18n key (with its namespace) and its values. */
export interface FormProblem {
  code: string
  values?: Record<string, string | number>
  /** Where the shell parser stopped (parse errors only). */
  position?: ParseErrorPosition
}

export interface IndexFormErrors {
  keys?: FormProblem
  name?: FormProblem
  ttl?: FormProblem
  partialFilter?: FormProblem
  /** Problems of option combinations. */
  options?: FormProblem
}

export interface ValidIndexForm {
  keys: Record<string, unknown>
  options: {
    name?: string
    unique?: true
    sparse?: true
    hidden?: true
    expireAfterSeconds?: number
    partialFilterExpression?: Record<string, unknown>
  }
}

export type IndexFormResult =
  { ok: true; value: ValidIndexForm } | { ok: false; errors: IndexFormErrors }

function isBsonNumber(value: unknown): boolean {
  if (typeof value === 'number') return true
  if (typeof value !== 'object' || value === null) return false
  const type = (value as { _bsontype?: unknown })._bsontype
  return type === 'Int32' || type === 'Double' || type === 'Long' || type === 'Decimal128'
}

function numericValue(value: unknown): number {
  if (typeof value === 'number') return value
  return Number(String(value))
}

/** A key value MongoDB accepts: a non-zero number or an index type name. */
function isKeyValue(value: unknown): boolean {
  if (typeof value === 'string') return (INDEX_KEY_TYPES as readonly string[]).includes(value)
  if (!isBsonNumber(value)) return false
  const n = numericValue(value)
  return Number.isFinite(n) && n !== 0
}

function parseDocument(text: string): { value: Record<string, unknown> } | FormProblem {
  const result = parseShellField(text, 'filter')
  if (!result.ok) {
    return result.error.position
      ? { code: result.error.code, position: result.error.position }
      : { code: result.error.code }
  }
  return { value: result.value as Record<string, unknown> }
}

function parseKeys(text: string): { value: Record<string, unknown> } | FormProblem {
  if (text.trim() === '') return { code: 'indexes:form.keysRequired' }
  const parsed = parseDocument(text)
  if (!('value' in parsed)) return parsed
  const entries = Object.entries(parsed.value)
  if (entries.length === 0) return { code: 'indexes:form.keysRequired' }
  const bad = entries.find(([, value]) => !isKeyValue(value))
  if (bad) return { code: 'indexes:form.keyValueInvalid', values: { field: bad[0] } }
  return parsed
}

function parseTtl(text: string): number | undefined | FormProblem {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  if (!/^\d+$/.test(trimmed) || Number(trimmed) > MAX_EXPIRE_AFTER_SECONDS) {
    return { code: 'indexes:form.ttlInvalid', values: { max: MAX_EXPIRE_AFTER_SECONDS } }
  }
  return Number(trimmed)
}

/** Validates the form; on success gives the keys and options to send. */
export function validateIndexForm(values: IndexFormValues): IndexFormResult {
  const errors: IndexFormErrors = {}
  const keys = parseKeys(values.keys)
  if (!('value' in keys)) errors.keys = keys

  const name = values.name.trim()
  if (name.length > MAX_INDEX_NAME_LENGTH) {
    errors.name = { code: 'indexes:form.nameTooLong', values: { max: MAX_INDEX_NAME_LENGTH } }
  }

  const ttl = parseTtl(values.ttl)
  if (typeof ttl === 'object') errors.ttl = ttl
  else if (ttl !== undefined && 'value' in keys && Object.keys(keys.value).length > 1) {
    errors.ttl = { code: 'indexes:form.ttlSingleField' }
  }

  let partial: Record<string, unknown> | undefined
  if (values.partialFilter.trim() !== '') {
    const parsed = parseDocument(values.partialFilter)
    if (!('value' in parsed)) errors.partialFilter = parsed
    else if (Object.keys(parsed.value).length === 0) {
      errors.partialFilter = { code: 'indexes:form.partialEmpty' }
    } else partial = parsed.value
  }
  if (values.sparse && values.partialFilter.trim() !== '') {
    errors.options = { code: 'indexes:form.sparseAndPartial' }
  }

  if (Object.keys(errors).length > 0 || !('value' in keys)) return { ok: false, errors }
  const options: ValidIndexForm['options'] = {}
  if (name !== '') options.name = name
  if (values.unique) options.unique = true
  if (values.sparse) options.sparse = true
  if (values.hidden) options.hidden = true
  if (typeof ttl === 'number') options.expireAfterSeconds = ttl
  if (partial) options.partialFilterExpression = partial
  return { ok: true, value: { keys: keys.value, options } }
}

/** The IPC request for a valid form (keys and filter as canonical EJSON). */
export function createIndexRequest(ref: CollectionRef, form: ValidIndexForm): CreateIndexRequest {
  const { partialFilterExpression, ...rest } = form.options
  return {
    connectionId: ref.connectionId,
    database: ref.database,
    collection: ref.collection,
    keys: toIpc(form.keys),
    options: {
      ...rest,
      ...(partialFilterExpression
        ? { partialFilterExpression: toIpc(partialFilterExpression) }
        : {})
    }
  }
}

/** A field as formatted shell code when it parses, else as typed (so the preview follows). */
function fieldCode(text: string): string {
  const result = parseShellField(text, 'filter')
  return result.ok ? formatShellValue(result.value) : text.trim()
}

/**
 * e.g. `db.getSiblingDB("shop").getCollection("orders").createIndex({ status: 1 },
 * { name: "by_status", unique: true })` (on one line). Options left empty are omitted.
 */
export function buildCreateIndexShellCode(ref: CollectionRef, values: IndexFormValues): string {
  const target =
    `db.getSiblingDB(${quoteShellString(ref.database)})` +
    `.getCollection(${quoteShellString(ref.collection)})`
  const keys = values.keys.trim() === '' ? '{}' : fieldCode(values.keys)
  const options: string[] = []
  const name = values.name.trim()
  if (name !== '') options.push(`name: ${quoteShellString(name)}`)
  if (values.unique) options.push('unique: true')
  if (values.sparse) options.push('sparse: true')
  if (values.hidden) options.push('hidden: true')
  const ttl = values.ttl.trim()
  if (ttl !== '') options.push(`expireAfterSeconds: ${/^\d+$/.test(ttl) ? Number(ttl) : ttl}`)
  if (values.partialFilter.trim() !== '') {
    options.push(`partialFilterExpression: ${fieldCode(values.partialFilter)}`)
  }
  const args = options.length > 0 ? `${keys}, { ${options.join(', ')} }` : keys
  return `${target}.createIndex(${args})`
}
