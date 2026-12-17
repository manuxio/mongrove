/**
 * Arguments and results of MCP tools (features/mcp-server.md, "Arguments and results").
 *
 * - Input: filters, projections, pipelines and documents are accepted as Extended JSON
 *   (relaxed or canonical), either as JSON values or as text. Text that is not JSON is read
 *   as MongoDB shell syntax by the same safe parser as the query bar (`parseShellField`,
 *   never evaluated as code).
 * - Output: Extended JSON relaxed text, so BSON types survive. Binary values (except UUIDs)
 *   are replaced by a placeholder with their length, and the text is cut at the response
 *   limit with a notice.
 */
import { EJSON } from 'bson'
import type { Document } from 'mongodb'
import { parseShellField } from '@shared/query/parse-shell'
import { McpToolError } from './errors'

/** A value as received in tool arguments: JSON, or text (EJSON or shell syntax). */
export type JsonArgument = unknown

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseText(text: string, what: string): unknown {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  try {
    return EJSON.parse(trimmed, { relaxed: true })
  } catch {
    // Not JSON: shell syntax (ObjectId("…"), ISODate("…"), unquoted keys…). The shell
    // parser reads one object, so arrays are wrapped.
    const result = parseShellField(`{ value: ${trimmed}\n}`, 'filter')
    if (!result.ok) {
      const at = result.error.position
        ? ` (line ${result.error.position.line}, column ${result.error.position.column})`
        : ''
      throw new McpToolError(
        `${what} is neither Extended JSON nor valid shell syntax${at}: ${result.error.code.replace(/^errors:query\./, '')}`
      )
    }
    return (result.value as { value: unknown }).value
  }
}

function deserialize(value: unknown, what: string): unknown {
  try {
    return EJSON.deserialize(value as Document, { relaxed: true })
  } catch (error) {
    throw new McpToolError(`${what} is not valid Extended JSON: ${(error as Error).message}`)
  }
}

/** A document argument (filter, projection, sort, update, keys…); missing = `{}`. */
export function parseDocument(value: JsonArgument, what: string): Document {
  if (value === undefined || value === null) return {}
  const parsed = typeof value === 'string' ? parseText(value, what) : deserialize(value, what)
  if (parsed === undefined) return {}
  if (!isPlainObject(parsed)) throw new McpToolError(`${what} must be an object`)
  return parsed
}

/** An array argument (pipeline, documents to insert). */
export function parseArray(value: JsonArgument, what: string): unknown[] {
  if (value === undefined || value === null) return []
  const parsed = typeof value === 'string' ? parseText(value, what) : deserialize(value, what)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new McpToolError(`${what} must be an array`)
  return parsed as unknown[]
}

/** An update: an update document or an aggregation pipeline. */
export function parseUpdate(value: JsonArgument): Document | Document[] {
  const parsed =
    typeof value === 'string' ? parseText(value, 'update') : deserialize(value, 'update')
  if (Array.isArray(parsed)) {
    if (parsed.length === 0 || !parsed.every(isPlainObject)) {
      throw new McpToolError('update must be an object or a non-empty pipeline of stages')
    }
    return parsed
  }
  if (!isPlainObject(parsed) || Object.keys(parsed).length === 0) {
    throw new McpToolError('update must be a non-empty object or a pipeline')
  }
  return parsed
}

// ---------------------------------------------------------------------------------------

interface BinaryLike {
  _bsontype: 'Binary'
  sub_type: number
  length(): number
}

function isBinary(value: unknown): value is BinaryLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { _bsontype?: unknown })._bsontype === 'Binary'
  )
}

const UUID_SUBTYPES = new Set([3, 4])

/**
 * Replaces binary values by a placeholder string with their length (UUIDs are kept: they are
 * identifiers). Returns a new structure; BSON values other than Binary are kept as they are.
 */
export function replaceBinaries(value: unknown, depth = 0): unknown {
  if (depth > 200) return value
  if (isBinary(value)) {
    const length = value.length()
    if (UUID_SUBTYPES.has(value.sub_type) && length === 16) return value
    return `<binary data: ${length} bytes, subtype ${value.sub_type}>`
  }
  if (Array.isArray(value)) return value.map((item) => replaceBinaries(item, depth + 1))
  if (isPlainObject(value) && (value as { _bsontype?: unknown })._bsontype === undefined) {
    const proto = Object.getPrototypeOf(value) as unknown
    if (proto !== Object.prototype && proto !== null) return value
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) out[key] = replaceBinaries(item, depth + 1)
    return out
  }
  return value
}

/** Relaxed Extended JSON text of any value (binary placeholders applied). */
export function toRelaxedJson(value: unknown, indent?: number): string {
  return EJSON.stringify(replaceBinaries(value), undefined, indent, { relaxed: true })
}

export function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

/** The text of a list of documents with `fields`, cut to fit `maxBytes` with a notice. */
export interface DocumentsResult {
  text: string
  shown: number
  truncated: boolean
}

/** Documents read from a cursor, already serialised, without holding more than needed. */
export interface CollectedDocuments {
  serialized: string[]
  /** More documents exist after `limit` (or the byte limit stopped the read). */
  hasMore: boolean
  /** The read stopped because the documents went over the byte limit. */
  stoppedAtBytes: boolean
}

/** What `collectDocuments` reads from: a find or aggregation cursor. */
export interface DocumentCursor {
  [Symbol.asyncIterator](): AsyncIterator<unknown>
  close(): Promise<void>
}

/**
 * Reads at most `limit` documents (and one more, to know whether there are more) from
 * `cursor`, serialising each one at once and stopping as soon as they add up to more than
 * `maxBytes`: a large result is never held in memory as a whole. The cursor is closed.
 */
export async function collectDocuments(
  cursor: DocumentCursor,
  limit: number,
  maxBytes: number
): Promise<CollectedDocuments> {
  const serialized: string[] = []
  let bytes = 0
  let hasMore = false
  let stoppedAtBytes = false
  try {
    for await (const document of cursor) {
      if (serialized.length >= limit) {
        hasMore = true
        break
      }
      const text = toRelaxedJson(document)
      serialized.push(text)
      bytes += byteLength(text) + 1
      if (bytes > maxBytes) {
        stoppedAtBytes = true
        hasMore = true
        break
      }
    }
  } finally {
    await cursor.close().catch(() => undefined)
  }
  return { serialized, hasMore, stoppedAtBytes }
}

/**
 * Builds `{ ...fields, documents: [...] }` as relaxed EJSON. When it is larger than
 * `maxBytes`, documents are dropped from the end and a `truncated` notice says how many are
 * shown. A single document larger than the limit is replaced by a notice too.
 */
export function documentsResult(
  documents: readonly unknown[],
  fields: Record<string, unknown>,
  maxBytes: number
): DocumentsResult {
  return serializedDocumentsResult(
    documents.map((doc) => toRelaxedJson(doc)),
    fields,
    maxBytes,
    true
  )
}

/**
 * `documentsResult` of documents already serialised. `totalKnown` is false when the read
 * stopped at the byte limit, so the notice does not claim a total.
 */
export function serializedDocumentsResult(
  serialized: readonly string[],
  fields: Record<string, unknown>,
  maxBytes: number,
  totalKnown: boolean
): DocumentsResult {
  const render = (count: number, notice?: string): string => {
    const head = { ...fields, ...(notice ? { truncated: notice } : {}) }
    const headText = JSON.stringify(head)
    const body = `"documents":[${serialized.slice(0, count).join(',')}]`
    return headText === '{}' ? `{${body}}` : `${headText.slice(0, -1)},${body}}`
  }
  const full = render(serialized.length)
  if (totalKnown && byteLength(full) <= maxBytes) {
    return { text: full, shown: serialized.length, truncated: false }
  }
  const notice = (shown: number): string =>
    (totalKnown
      ? `Result truncated: ${shown} of ${serialized.length} documents shown`
      : `Result truncated: ${shown} documents shown (more match)`) +
    ` because the response limit is ${Math.round(maxBytes / 1024)} KB. Use a projection, a ` +
    'smaller limit or a more selective filter.'
  // Binary search on the number of documents that fit.
  let low = 0
  let high = serialized.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (byteLength(render(mid, notice(mid))) <= maxBytes) low = mid
    else high = mid - 1
  }
  return { text: render(low, notice(low)), shown: low, truncated: true }
}

/** Any other result as relaxed EJSON, cut at `maxBytes` with a notice. */
export function valueResult(
  value: unknown,
  maxBytes: number
): { text: string; truncated: boolean } {
  const text = toRelaxedJson(value, 2)
  if (byteLength(text) <= maxBytes) return { text, truncated: false }
  const notice = `\n… Result truncated at ${Math.round(maxBytes / 1024)} KB.`
  let cut = Buffer.from(text, 'utf8')
    .subarray(0, maxBytes - byteLength(notice))
    .toString('utf8')
  // A cut inside a multi-byte character leaves a replacement character: drop it.
  cut = cut.replace(/�$/, '')
  return { text: cut + notice, truncated: true }
}
