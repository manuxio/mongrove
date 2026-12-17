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
  MAX_INDEX_LANGUAGE_LENGTH,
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
  /** Collation document in shell syntax, e.g. `{ locale: "en", strength: 2 }`; empty for none. */
  collation: string
  /** Text indexes: field weights in shell syntax; empty for the default (1 each). */
  weights: string
  /** Text indexes: default language (`english`, `none`, …); empty for the server default. */
  defaultLanguage: string
  /** Wildcard indexes: projection in shell syntax, e.g. `{ secret: 0 }`; empty for all fields. */
  wildcardProjection: string
}

export const EMPTY_INDEX_FORM: IndexFormValues = {
  keys: '',
  name: '',
  unique: false,
  sparse: false,
  hidden: false,
  ttl: '',
  partialFilter: '',
  collation: '',
  weights: '',
  defaultLanguage: '',
  wildcardProjection: ''
}

/** Largest text index weight accepted by the server. */
export const MAX_TEXT_WEIGHT = 99_999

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
  collation?: FormProblem
  weights?: FormProblem
  defaultLanguage?: FormProblem
  wildcardProjection?: FormProblem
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
    collation?: Record<string, unknown>
    weights?: Record<string, unknown>
    defaultLanguage?: string
    wildcardProjection?: Record<string, unknown>
  }
}

/** What kind of index the keys describe: the options shown depend on it. */
export interface IndexKeyKinds {
  /** A `"text"` key: weights and default language apply. */
  text: boolean
  /** A wildcard key (`$**` or `path.$**`) that is not text: a projection applies. */
  wildcard: boolean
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

/** Index kinds of the typed keys (none while they do not parse). */
export function indexKeyKinds(keysText: string): IndexKeyKinds {
  if (keysText.trim() === '') return { text: false, wildcard: false }
  const parsed = parseShellField(keysText, 'filter')
  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
    return { text: false, wildcard: false }
  }
  const entries = Object.entries(parsed.value as Record<string, unknown>)
  const text = entries.some(([, value]) => value === 'text')
  const wildcard = !text && entries.some(([field]) => field === '$**' || field.endsWith('.$**'))
  return { text, wildcard }
}

/** An optional document field: undefined when empty, else the document or a problem. */
function optionalDocument(
  text: string,
  emptyCode: string
): { value: Record<string, unknown> } | FormProblem | undefined {
  if (text.trim() === '') return undefined
  const parsed = parseDocument(text)
  if (!('value' in parsed)) return parsed
  if (Object.keys(parsed.value).length === 0) return { code: emptyCode }
  return parsed
}

function parseWeights(text: string): { value: Record<string, unknown> } | FormProblem | undefined {
  const parsed = optionalDocument(text, 'indexes:form.weightsEmpty')
  if (!parsed || !('value' in parsed)) return parsed
  const bad = Object.entries(parsed.value).find(([, value]) => {
    if (!isBsonNumber(value)) return true
    const n = numericValue(value)
    return !Number.isInteger(n) || n < 1 || n > MAX_TEXT_WEIGHT
  })
  if (bad) {
    return { code: 'indexes:form.weightInvalid', values: { field: bad[0], max: MAX_TEXT_WEIGHT } }
  }
  return parsed
}

function parseCollation(
  text: string
): { value: Record<string, unknown> } | FormProblem | undefined {
  const parsed = optionalDocument(text, 'indexes:form.collationLocale')
  if (!parsed || !('value' in parsed)) return parsed
  const locale = parsed.value['locale']
  if (typeof locale !== 'string' || locale.trim() === '') {
    return { code: 'indexes:form.collationLocale' }
  }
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

  const collation = parseCollation(values.collation)
  if (collation && !('value' in collation)) errors.collation = collation

  // Text and wildcard options only count when the keys make them apply (else ignored).
  const kinds = indexKeyKinds(values.keys)
  const weights = kinds.text ? parseWeights(values.weights) : undefined
  if (weights && !('value' in weights)) errors.weights = weights
  const language = kinds.text ? values.defaultLanguage.trim() : ''
  if (language.length > MAX_INDEX_LANGUAGE_LENGTH) {
    errors.defaultLanguage = {
      code: 'indexes:form.languageTooLong',
      values: { max: MAX_INDEX_LANGUAGE_LENGTH }
    }
  }
  const projection = kinds.wildcard
    ? optionalDocument(values.wildcardProjection, 'indexes:form.projectionEmpty')
    : undefined
  if (projection && !('value' in projection)) errors.wildcardProjection = projection

  if (Object.keys(errors).length > 0 || !('value' in keys)) return { ok: false, errors }
  const options: ValidIndexForm['options'] = {}
  if (name !== '') options.name = name
  if (values.unique) options.unique = true
  if (values.sparse) options.sparse = true
  if (values.hidden) options.hidden = true
  if (typeof ttl === 'number') options.expireAfterSeconds = ttl
  if (partial) options.partialFilterExpression = partial
  if (collation && 'value' in collation) options.collation = collation.value
  if (weights && 'value' in weights) options.weights = weights.value
  if (language !== '') options.defaultLanguage = language
  if (projection && 'value' in projection) options.wildcardProjection = projection.value
  return { ok: true, value: { keys: keys.value, options } }
}

/** The IPC request for a valid form (keys and filter as canonical EJSON). */
export function createIndexRequest(ref: CollectionRef, form: ValidIndexForm): CreateIndexRequest {
  const { partialFilterExpression, collation, weights, wildcardProjection, ...rest } = form.options
  return {
    connectionId: ref.connectionId,
    database: ref.database,
    collection: ref.collection,
    keys: toIpc(form.keys),
    options: {
      ...rest,
      ...(partialFilterExpression
        ? { partialFilterExpression: toIpc(partialFilterExpression) }
        : {}),
      ...(collation ? { collation: toIpc(collation) } : {}),
      ...(weights ? { weights: toIpc(weights) } : {}),
      ...(wildcardProjection ? { wildcardProjection: toIpc(wildcardProjection) } : {})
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
  if (values.collation.trim() !== '') options.push(`collation: ${fieldCode(values.collation)}`)
  const kinds = indexKeyKinds(values.keys)
  if (kinds.text && values.weights.trim() !== '') {
    options.push(`weights: ${fieldCode(values.weights)}`)
  }
  const language = values.defaultLanguage.trim()
  if (kinds.text && language !== '') {
    options.push(`default_language: ${quoteShellString(language)}`)
  }
  if (kinds.wildcard && values.wildcardProjection.trim() !== '') {
    options.push(`wildcardProjection: ${fieldCode(values.wildcardProjection)}`)
  }
  const args = options.length > 0 ? `${keys}, { ${options.join(', ')} }` : keys
  return `${target}.createIndex(${args})`
}
