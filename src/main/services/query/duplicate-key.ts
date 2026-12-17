import type { Collection, Document } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import type { WriteErrorDetails } from '@shared/types/write-errors'
import { writeErrorDetails } from './mongo-errors'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The document a bulk write error is about: `insertMany` keeps the inserted document as
 * `op`; `bulkWrite` replacements and updates keep `{ q, u }` (the replacement is `u`).
 */
function documentOf(error: unknown): Document | undefined {
  if (!isObject(error)) return undefined
  const raw = isObject(error['err']) ? error['err'] : error
  const op = raw['op']
  if (!isObject(op)) return undefined
  if ('q' in op && 'u' in op) return isObject(op['u']) ? op['u'] : undefined
  return op
}

/** The value of a dotted path, or undefined when it crosses an array (multikey: ambiguous). */
function valueAt(document: Document, path: string): unknown {
  let current: unknown = document
  for (const part of path.split('.')) {
    if (!isObject(current)) return Array.isArray(current) ? undefined : null
    if (!(part in current)) return null
    current = current[part]
  }
  return Array.isArray(current) ? undefined : current
}

/**
 * Completes the duplicate-key details of `insertMany` / `bulkWrite` errors. The driver
 * keeps only `code`, `errmsg` and `op` of each refused document, so the index's key pattern
 * is read once (on the first error that needs it) and the duplicated value is taken from
 * the document itself, with its BSON types. A missing field counts as `null`, as for the
 * unique index.
 */
export class DuplicateKeyResolver {
  private patterns: Promise<Map<string, Document>> | undefined

  constructor(private readonly collection: Collection) {}

  /**
   * The details of one write error: a driver `WriteError`, a raw `writeErrors` item or a
   * `MongoBulkWriteError` (its first refused document).
   */
  async details(thrown: unknown): Promise<WriteErrorDetails | undefined> {
    const writeErrors = isObject(thrown) ? thrown['writeErrors'] : undefined
    const error: unknown =
      Array.isArray(writeErrors) && writeErrors.length > 0 ? writeErrors[0] : thrown
    const details = writeErrorDetails(error)
    if (!details?.indexName || details.keyValue) return details
    const document = documentOf(error)
    const pattern = (await this.keyPatterns()).get(details.indexName)
    if (!document || !pattern) return details
    const keyValue: Document = {}
    for (const field of Object.keys(pattern)) {
      const value = valueAt(document, field)
      if (value === undefined) return { ...details, keyPattern: toIpc(pattern) }
      keyValue[field] = value
    }
    return { ...details, keyPattern: toIpc(pattern), keyValue: toIpc(keyValue) }
  }

  private keyPatterns(): Promise<Map<string, Document>> {
    this.patterns ??= this.collection.indexes().then(
      (indexes) =>
        new Map(
          indexes
            .filter((index) => typeof index.name === 'string' && isObject(index.key))
            .map((index) => [index.name as string, index.key])
        ),
      () => new Map<string, Document>()
    )
    return this.patterns
  }
}
