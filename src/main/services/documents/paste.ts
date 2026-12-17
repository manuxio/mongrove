/**
 * Writing of pasted documents (features/paste-documents.md, *Paste: writing*): one batch per
 * request, `ordered: false` except in *stop on the first duplicate* mode. The renderer sends
 * the batches one after the other, so it shows progress and can stop between two batches,
 * in the desktop app and in server mode alike.
 */
import { BSON } from 'bson'
import {
  MongoBulkWriteError,
  MongoServerError,
  type AnyBulkWriteOperation,
  type Collection,
  type Document
} from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { DOCUMENT_ERROR_CODES, MAX_DOCUMENTS_PER_REQUEST } from '@shared/types/documents'
import type {
  PasteDocumentsRequest,
  PasteDocumentsResponse,
  PasteFailure,
  PasteIdMode
} from '@shared/types/paste'
import { invalidRequest } from '../../ipc/errors'
import { DuplicateKeyResolver } from '../query/duplicate-key'
import { DOCUMENT_VALIDATION_FAILURE, DUPLICATE_KEY } from '../query/mongo-errors'
const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024

function isDocument(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** Decodes and checks the batch: 1 to MAX_DOCUMENTS_PER_REQUEST documents. */
export function decodePasteDocuments(request: PasteDocumentsRequest): Document[] {
  let value: unknown
  try {
    value = fromIpc(request.documents)
  } catch {
    throw invalidRequest('documents is not valid canonical Extended JSON')
  }
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_DOCUMENTS_PER_REQUEST) {
    throw invalidRequest(`documents must have 1 to ${MAX_DOCUMENTS_PER_REQUEST} elements`)
  }
  if (!value.every(isDocument)) throw invalidRequest('documents must contain only documents')
  return value
}

function errorCodeOf(code: unknown): string {
  if (code === DUPLICATE_KEY) return DOCUMENT_ERROR_CODES.duplicateKey
  if (code === DOCUMENT_VALIDATION_FAILURE) return DOCUMENT_ERROR_CODES.validationFailed
  return DOCUMENT_ERROR_CODES.writeFailed
}

/** A duplicate on the `_id` index (not on another unique index). */
function isDuplicateId(code: unknown, message: string): boolean {
  return code === DUPLICATE_KEY && /index: _id_ /.test(message)
}

interface WriteErrorLike {
  index: number
  code: unknown
  errmsg?: string
}

function writeErrorsOf(error: MongoBulkWriteError): WriteErrorLike[] {
  const errors = error.writeErrors as unknown
  return (Array.isArray(errors) ? errors : [errors]) as WriteErrorLike[]
}

/**
 * Writes one batch of pasted documents. Documents over 16 MiB are reported as failed
 * without being sent. Typed confirmation is checked by the caller.
 */
export async function writePasteBatch(
  collection: Collection,
  input: readonly Document[],
  idMode: PasteIdMode
): Promise<PasteDocumentsResponse> {
  const response: PasteDocumentsResponse = {
    inserted: 0,
    replaced: 0,
    skipped: 0,
    failed: [],
    stopped: false
  }
  // Positions of the documents actually sent, in input indexes.
  const positions: number[] = []
  const documents: Document[] = []
  input.forEach((source, index) => {
    // *Stop* mode: nothing after the first failed document is written.
    if (idMode === 'stop' && response.failed.length > 0) {
      response.stopped = true
      return
    }
    let document = source
    if (idMode === 'generate' && '_id' in document) {
      document = { ...document }
      delete document['_id']
    }
    if (BSON.calculateObjectSize(document) > MAX_DOCUMENT_BYTES) {
      response.failed.push({
        index,
        errorCode: DOCUMENT_ERROR_CODES.tooLarge,
        errorMessage: ''
      })
      return
    }
    positions.push(index)
    // The driver adds a missing `_id` to the object it receives: give it a copy.
    documents.push({ ...document })
  })
  if (documents.length === 0) return response

  const failures: PasteFailure[] = []
  const resolver = new DuplicateKeyResolver(collection)
  const fail = async (error: WriteErrorLike): Promise<void> => {
    const message = error.errmsg ?? ''
    if (idMode === 'skip' && isDuplicateId(error.code, message)) {
      response.skipped++
      return
    }
    const details = await resolver.details(error)
    failures.push({
      index: positions[error.index] ?? error.index,
      errorCode: errorCodeOf(error.code),
      errorMessage: message,
      ...(details ? { errorDetails: details } : {})
    })
  }

  try {
    if (idMode === 'replace') {
      const operations = documents.map((document): AnyBulkWriteOperation => {
        if (!('_id' in document)) return { insertOne: { document } }
        const filter: Document = { _id: document['_id'] as unknown }
        return { replaceOne: { filter, replacement: document, upsert: true } }
      })
      const result = await collection.bulkWrite(operations, { ordered: false })
      response.inserted = result.insertedCount + result.upsertedCount
      response.replaced = result.matchedCount
    } else {
      const result = await collection.insertMany(documents, { ordered: idMode === 'stop' })
      response.inserted = result.insertedCount
    }
  } catch (error) {
    if (error instanceof MongoBulkWriteError) {
      response.inserted = error.insertedCount + error.upsertedCount
      response.replaced = error.matchedCount
      for (const writeError of writeErrorsOf(error)) await fail(writeError)
      if (idMode === 'stop') response.stopped = true
    } else if (error instanceof MongoServerError) {
      // A whole-batch refusal (e.g. not authorised): every document failed.
      const message = error.errmsg ?? error.message
      positions.forEach((index) =>
        failures.push({ index, errorCode: errorCodeOf(error.code), errorMessage: message })
      )
      if (idMode === 'stop') response.stopped = true
    } else {
      throw error
    }
  }
  response.failed.push(...failures)
  response.failed.sort((a, b) => a.index - b.index)
  return response
}
