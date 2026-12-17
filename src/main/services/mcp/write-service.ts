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
/**
 * Largest text of one part of an operation (filter, update, keys…). The confirmation never
 * cuts what it shows: an operation that does not fit is refused without asking, so padding a
 * filter cannot push the update or its options out of sight.
 */
export const MAX_PART_TEXT = 20_000
/** Largest text of the documents of one insert (all of them are shown). */
export const MAX_INSERT_TEXT = 100_000

/** A JavaScript identifier that `db.<name>` can reach (not a method of `db`). */
const SHELL_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const DB_MEMBERS = new Set(['getCollection', 'getName', 'getSiblingDB', 'runCommand', 'stats'])

/** `db.orders` or `db.getCollection("weird name")`. */
export function shellCollection(name: string): string {
  return SHELL_IDENTIFIER.test(name) && !DB_MEMBERS.has(name)
    ? `db.${name}`
    : `db.getCollection(${quoteShellString(name)})`
}

/**
 * The operation as shell code, every part in full, or null when a part is longer than its
 * limit. Parts are declared as constants in the order given (what the write does first, the
 * filter last), then the call uses them, so the text stays valid shell syntax.
 */
function render(
  collection: string,
  method: string,
  parts: { name: string; value: string; max: number }[],
  args: string[] = parts.map((part) => part.name)
): string | null {
  if (parts.some((part) => part.value.length > part.max)) return null
  const declarations = parts.map((part) => `const ${part.name} = ${part.value}`)
  const call = `${shellCollection(collection)}.${method}(${args.join(', ')})`
  return [...declarations, call].join('\n')
}

/** Every document to insert, after a count; null when they do not fit in full. */
export function insertShell(collection: string, documents: readonly Document[]): string | null {
  const shown = documents.map((doc) => formatShellValue(doc))
  const text = `[\n  ${shown.join(',\n  ')}\n]`
  const operation = render(collection, 'insertMany', [
    { name: 'documents', value: text, max: MAX_INSERT_TEXT }
  ])
  return operation === null
    ? null
    : `// ${documents.length} document${documents.length === 1 ? '' : 's'}\n${operation}`
}

export function updateShell(
  collection: string,
  filter: Document,
  update: Document | Document[],
  many: boolean,
  upsert: boolean
): string | null {
  return render(
    collection,
    many ? 'updateMany' : 'updateOne',
    [
      { name: 'update', value: formatShellValue(update), max: MAX_PART_TEXT },
      { name: 'options', value: `{ upsert: ${upsert ? 'true' : 'false'} }`, max: MAX_PART_TEXT },
      { name: 'filter', value: formatShellValue(filter), max: MAX_PART_TEXT }
    ],
    ['filter', 'update', 'options']
  )
}

export function deleteShell(collection: string, filter: Document, many: boolean): string | null {
  return render(collection, many ? 'deleteMany' : 'deleteOne', [
    { name: 'filter', value: formatShellValue(filter), max: MAX_PART_TEXT }
  ])
}

export function createIndexShell(
  collection: string,
  keys: Document,
  options: CreateIndexesOptions
): string | null {
  return render(collection, 'createIndex', [
    { name: 'keys', value: formatShellValue(keys), max: MAX_PART_TEXT },
    { name: 'options', value: formatShellValue(options), max: MAX_PART_TEXT }
  ])
}

/**
 * Documents a new TTL index would delete at once: those whose indexed date is already older
 * than `expireAfterSeconds` (and that match the partial filter). null when it cannot be
 * counted (compound keys, or the count failed).
 */
export async function countExpiring(
  collection: Collection,
  keys: Document,
  options: CreateIndexesOptions,
  maxTimeMS: number,
  now: number = Date.now()
): Promise<number | null> {
  const fields = Object.keys(keys)
  const field = fields[0]
  if (fields.length !== 1 || field === undefined || options.expireAfterSeconds === undefined) {
    return null
  }
  const cutoff = new Date(now - options.expireAfterSeconds * 1000)
  const expired: Document = { [field]: { $lt: cutoff } }
  const filter = options.partialFilterExpression
    ? { $and: [expired, options.partialFilterExpression] }
    : expired
  try {
    return await collection.countDocuments(filter, { maxTimeMS })
  } catch {
    return null
  }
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
