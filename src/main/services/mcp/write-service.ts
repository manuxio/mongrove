/**
 * Writes made by MCP tools (insert, update, delete, create index), directly with the driver.
 * The document-editing service (`services/documents/document-service.ts`) serves the UI;
 * MCP keeps its own write path because its confirmation flow differs (previews, trust,
 * confirmation in the user's window). Every write is confirmed by the caller (see
 * `tools.ts`) before `execute` runs.
 */
import type { Collection, CreateIndexesOptions, Document } from 'mongodb'
import { formatShellValue, quoteShellString } from '@shared/query/shell-format'

/** What a write would touch, counted just before asking. */
export interface WritePreview {
  affected: number | null
  samples: Document[]
}

export const SAMPLE_COUNT = 3
const MAX_OPERATION_TEXT = 20_000
const MAX_DOCUMENTS_SHOWN = 50

/** A JavaScript identifier that `db.<name>` can reach (not a method of `db`). */
const SHELL_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const DB_MEMBERS = new Set(['getCollection', 'getName', 'getSiblingDB', 'runCommand', 'stats'])

/** `db.orders` or `db.getCollection("weird name")`. */
export function shellCollection(name: string): string {
  return SHELL_IDENTIFIER.test(name) && !DB_MEMBERS.has(name)
    ? `db.${name}`
    : `db.getCollection(${quoteShellString(name)})`
}

function cap(text: string): string {
  return text.length <= MAX_OPERATION_TEXT ? text : `${text.slice(0, MAX_OPERATION_TEXT)}\n// …`
}

function call(collection: string, method: string, args: string[]): string {
  if (args.length === 0) return `${shellCollection(collection)}.${method}()`
  return cap(`${shellCollection(collection)}.${method}(\n  ${args.join(',\n  ')}\n)`)
}

export function insertShell(collection: string, documents: readonly Document[]): string {
  const shown = documents.slice(0, MAX_DOCUMENTS_SHOWN).map((doc) => formatShellValue(doc))
  const more = documents.length - shown.length
  const items = more > 0 ? [...shown, `// … ${more} more documents`] : shown
  return cap(`${shellCollection(collection)}.insertMany([\n  ${items.join(',\n  ')}\n])`)
}

export function updateShell(
  collection: string,
  filter: Document,
  update: Document | Document[],
  many: boolean,
  upsert: boolean
): string {
  const args = [formatShellValue(filter), formatShellValue(update)]
  if (upsert) args.push('{ upsert: true }')
  return call(collection, many ? 'updateMany' : 'updateOne', args)
}

export function deleteShell(collection: string, filter: Document, many: boolean): string {
  return call(collection, many ? 'deleteMany' : 'deleteOne', [formatShellValue(filter)])
}

export function createIndexShell(
  collection: string,
  keys: Document,
  options: CreateIndexesOptions
): string {
  const args = [formatShellValue(keys)]
  if (Object.keys(options).length > 0) args.push(formatShellValue(options))
  return call(collection, 'createIndex', args)
}

/** Documents matched by `filter` (at most one when `many` is false) and a few samples. */
export async function previewFilter(
  collection: Collection,
  filter: Document,
  many: boolean,
  maxTimeMS: number
): Promise<WritePreview> {
  const affected = await collection.countDocuments(filter, {
    maxTimeMS,
    ...(many ? {} : { limit: 1 })
  })
  const samples = await collection
    .find(filter, { maxTimeMS, limit: many ? SAMPLE_COUNT : 1 })
    .toArray()
  return { affected, samples }
}

export async function insertDocuments(
  collection: Collection,
  documents: Document[]
): Promise<{ insertedCount: number; insertedIds: unknown[] }> {
  const result = await collection.insertMany(documents, { ordered: true })
  return {
    insertedCount: result.insertedCount,
    insertedIds: Object.values(result.insertedIds)
  }
}

export async function updateDocuments(
  collection: Collection,
  filter: Document,
  update: Document | Document[],
  many: boolean,
  upsert: boolean
): Promise<{ matchedCount: number; modifiedCount: number; upsertedId: unknown }> {
  const result = many
    ? await collection.updateMany(filter, update, { upsert })
    : await collection.updateOne(filter, update, { upsert })
  return {
    matchedCount: result.matchedCount,
    modifiedCount: result.modifiedCount,
    upsertedId: result.upsertedId ?? null
  }
}

export async function deleteDocuments(
  collection: Collection,
  filter: Document,
  many: boolean
): Promise<{ deletedCount: number }> {
  const result = many ? await collection.deleteMany(filter) : await collection.deleteOne(filter)
  return { deletedCount: result.deletedCount }
}

export async function createIndex(
  collection: Collection,
  keys: Document,
  options: CreateIndexesOptions
): Promise<{ name: string }> {
  const name = await collection.createIndex(keys, options)
  return { name }
}
