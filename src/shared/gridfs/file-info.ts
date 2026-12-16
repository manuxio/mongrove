/**
 * Display values of a GridFS file document (features/gridfs.md). The document itself keeps
 * its BSON types; these are only the numbers and texts the file list shows.
 */
import { resolveContentType, type ResolvedContentType } from './content-type'

export interface GridFsFileSummary {
  /** The `_id`, as decoded (any BSON value). */
  id: unknown
  filename: string
  /** Size in bytes (0 when missing or invalid). */
  length: number
  chunkSize: number | null
  uploadDate: Date | null
  contentType: ResolvedContentType
  /** `md5` when the document has one (older drivers wrote it). */
  md5: string | null
  /** The `metadata` sub-document, or undefined when absent. */
  metadata: unknown
}

/** A BSON number (Int32, Long, Double, Decimal128) or JS number as a JS number. */
export function bsonNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'object' && value !== null) {
    const bson = value as {
      _bsontype?: unknown
      toNumber?: () => number
      valueOf?: () => unknown
      toString: () => string
    }
    if (typeof bson.toNumber === 'function') return bson.toNumber()
    const primitive = bson.valueOf?.()
    if (typeof primitive === 'number' && Number.isFinite(primitive)) return primitive
    // Decimal128 only has a text form.
    if (bson._bsontype === 'Decimal128') {
      const parsed = Number(bson.toString())
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Summary of a decoded file document; null when it is not a document. */
export function summarizeFile(document: unknown): GridFsFileSummary | null {
  if (!isRecord(document)) return null
  const uploadDate = document['uploadDate']
  return {
    id: document['_id'],
    filename: typeof document['filename'] === 'string' ? document['filename'] : '',
    length: Math.max(0, bsonNumber(document['length']) ?? 0),
    chunkSize: bsonNumber(document['chunkSize']),
    uploadDate:
      uploadDate instanceof Date && !Number.isNaN(uploadDate.getTime()) ? uploadDate : null,
    contentType: resolveContentType(document),
    md5: typeof document['md5'] === 'string' ? document['md5'] : null,
    metadata: document['metadata']
  }
}
