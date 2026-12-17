import { BSON } from 'bson'
import { MongoError, MongoServerError, type Collection, type Document } from 'mongodb'
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import {
  DOCUMENT_ERROR_CODES,
  MAX_DOCUMENTS_PER_REQUEST,
  type DeleteDocumentsRequest,
  type DeleteDocumentsResponse,
  type InsertDocumentsRequest,
  type InsertDocumentsResponse,
  type ReplaceDocumentsRequest,
  type ReplaceDocumentsResponse,
  type ReplaceResult
} from '@shared/types/documents'
import type { CollectionRef } from '@shared/types/explorer'
import type { PasteDocumentsRequest, PasteDocumentsResponse } from '@shared/types/paste'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { DuplicateKeyResolver } from '../query/duplicate-key'
import {
  DOCUMENT_VALIDATION_FAILURE,
  DUPLICATE_KEY,
  toQueryError,
  writeErrorDetails
} from '../query/mongo-errors'
import { decodePasteDocuments, writePasteBatch } from './paste'

/** Maximum BSON size of a MongoDB document. */
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024

/** Read options that keep every BSON type (as the query service reads documents). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

export interface DocumentServiceOptions {
  /**
   * Whether the connection asks for typed confirmation before destructive operations
   * (`appearance.typedConfirmation`). Defaults to the provider's saved configuration.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

interface DecodedReplacement {
  original: Document
  document: Document
}

/** Decodes a canonical EJSON payload, keeping every BSON type. */
function decode(payload: EjsonPayload, what: string): unknown {
  try {
    return fromIpc(payload)
  } catch {
    throw invalidRequest(`${what} is not valid canonical Extended JSON`)
  }
}

function isDocument(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function decodeArray(payload: EjsonPayload, what: string): unknown[] {
  const value = decode(payload, what)
  if (!Array.isArray(value)) throw invalidRequest(`${what} must be an array`)
  if (value.length === 0 || value.length > MAX_DOCUMENTS_PER_REQUEST) {
    throw invalidRequest(`${what} must have 1 to ${MAX_DOCUMENTS_PER_REQUEST} elements`)
  }
  return value
}

function decodeDocument(payload: EjsonPayload, what: string): Document {
  const value = decode(payload, what)
  if (!isDocument(value)) throw invalidRequest(`${what} must be a document`)
  return value
}

function checkSize(document: Document): void {
  if (BSON.calculateObjectSize(document) > MAX_DOCUMENT_BYTES) {
    throw new IpcRequestError(DOCUMENT_ERROR_CODES.tooLarge, 'Document is over 16 MiB')
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Same BSON type and value (as stored), compared through their serialised bytes. */
function sameValue(a: unknown, b: unknown): boolean {
  return bytesEqual(BSON.serialize({ v: a }), BSON.serialize({ v: b }))
}

/** The `errors:documents.*` code of a server write error. */
function writeErrorCode(error: MongoServerError): string {
  if (error.code === DUPLICATE_KEY) return DOCUMENT_ERROR_CODES.duplicateKey
  if (error.code === DOCUMENT_VALIDATION_FAILURE) return DOCUMENT_ERROR_CODES.validationFailed
  return DOCUMENT_ERROR_CODES.writeFailed
}

/** A server write error as an IPC error, with the index / validation details. */
async function writeError(
  error: MongoServerError,
  collection: Collection
): Promise<IpcRequestError> {
  const details = await new DuplicateKeyResolver(collection).details(error)
  return new IpcRequestError(writeErrorCode(error), serverMessage(error), details)
}

function serverMessage(error: MongoError): string {
  return error instanceof MongoServerError ? (error.errmsg ?? error.message) : error.message
}

/**
 * Inserts, replaces and deletes documents for the Result tab (features/document-editing.md).
 * Payloads are canonical EJSON in both directions, so BSON types survive unchanged.
 * Confirmations of destructive operations happen in the UI; this service additionally
 * enforces the typed confirmation of delete when the connection asks for it.
 */
export class DocumentService {
  constructor(
    private readonly provider: ClientProvider,
    private readonly options: DocumentServiceOptions = {}
  ) {}

  /** insertMany (ordered); returns the inserted `_id`s in input order. */
  async insert(request: InsertDocumentsRequest): Promise<InsertDocumentsResponse> {
    const documents = decodeArray(request.documents, 'documents').map((value) => {
      if (!isDocument(value)) throw invalidRequest('documents must contain only documents')
      checkSize(value)
      return value
    })
    const collection = this.collection(request)
    try {
      const result = await collection.insertMany(documents, { ordered: true })
      const ids = documents.map((_, index) => result.insertedIds[index])
      return { insertedIds: toIpc(ids) }
    } catch (error) {
      if (error instanceof MongoServerError) {
        throw await writeError(error, collection)
      }
      throw toQueryError(error)
    }
  }

  /**
   * Replaces each document on its own, in order (not a transaction). Every replacement is
   * checked (shape, `_id`, size) before anything is written. Unless `force` is set, the filter
   * also matches the document as it was read, so concurrent changes are never overwritten.
   */
  async replace(request: ReplaceDocumentsRequest): Promise<ReplaceDocumentsResponse> {
    if (
      request.replacements.length === 0 ||
      request.replacements.length > MAX_DOCUMENTS_PER_REQUEST
    ) {
      throw invalidRequest(`replacements must have 1 to ${MAX_DOCUMENTS_PER_REQUEST} elements`)
    }
    const decoded: DecodedReplacement[] = request.replacements.map((replacement, index) => {
      const original = decodeDocument(replacement.original, `replacements[${index}].original`)
      const document = decodeDocument(replacement.document, `replacements[${index}].document`)
      if (!('_id' in original)) throw invalidRequest(`replacements[${index}].original has no _id`)
      if (!('_id' in document) || !sameValue(original._id, document._id)) {
        throw new IpcRequestError(DOCUMENT_ERROR_CODES.idChanged, 'The _id cannot be changed')
      }
      checkSize(document)
      return { original, document }
    })

    const collection = this.collection(request)
    const results: ReplaceResult[] = []
    for (const [index, { original, document }] of decoded.entries()) {
      results.push(await this.replaceOne(collection, index, original, document, request.force))
    }
    return { results }
  }

  /** deleteMany by `_id`s, after the typed confirmation when the connection asks for it. */
  async delete(request: DeleteDocumentsRequest): Promise<DeleteDocumentsResponse> {
    const ids = decodeArray(request.ids, 'ids')
    if (await this.typedConfirmationRequired(request.connectionId)) {
      if (request.confirmName !== request.collection) {
        throw new IpcRequestError(
          DOCUMENT_ERROR_CODES.confirmationRequired,
          'The collection name must be typed to confirm'
        )
      }
    }
    const collection = this.collection(request)
    try {
      const filter: Document = { _id: { $in: ids } }
      const result = await collection.deleteMany(filter)
      return { deletedCount: result.deletedCount }
    } catch (error) {
      if (error instanceof MongoServerError) {
        throw await writeError(error, collection)
      }
      throw toQueryError(error)
    }
  }

  /**
   * Writes one batch of pasted documents (features/paste-documents.md). *Replace existing
   * documents* needs the typed confirmation when the connection asks for it.
   */
  async paste(request: PasteDocumentsRequest): Promise<PasteDocumentsResponse> {
    const documents = decodePasteDocuments(request)
    if (
      request.idMode === 'replace' &&
      (await this.typedConfirmationRequired(request.connectionId)) &&
      request.confirmName !== request.collection
    ) {
      throw new IpcRequestError(
        DOCUMENT_ERROR_CODES.confirmationRequired,
        'The collection name must be typed to confirm'
      )
    }
    try {
      return await writePasteBatch(this.collection(request), documents, request.idMode)
    } catch (error) {
      throw toQueryError(error)
    }
  }

  private async replaceOne(
    collection: Collection,
    index: number,
    original: Document,
    document: Document,
    force = false
  ): Promise<ReplaceResult> {
    if (bytesEqual(BSON.serialize(original), BSON.serialize(document))) {
      return { index, outcome: 'unchanged' }
    }
    const id: unknown = original._id
    const filter: Document = force
      ? { _id: id }
      : { _id: id, $expr: { $eq: ['$$ROOT', { $literal: original }] } }
    try {
      const result = await collection.replaceOne(filter, document)
      if (result.matchedCount > 0) return { index, outcome: 'replaced' }
      const byId: Document = { _id: id }
      const current = await collection.findOne(byId, { ...PRESERVE_TYPES, projection: { _id: 1 } })
      return { index, outcome: current === null ? 'notFound' : 'conflict' }
    } catch (error) {
      if (error instanceof MongoError) {
        const details = writeErrorDetails(error)
        return {
          index,
          outcome: 'error',
          errorCode:
            error instanceof MongoServerError
              ? writeErrorCode(error)
              : DOCUMENT_ERROR_CODES.writeFailed,
          errorMessage: serverMessage(error),
          ...(details ? { errorDetails: details } : {})
        }
      }
      throw error
    }
  }

  private async typedConfirmationRequired(connectionId: string): Promise<boolean> {
    if (this.options.typedConfirmationRequired) {
      return this.options.typedConfirmationRequired(connectionId)
    }
    return this.provider.getConfig(connectionId).appearance.typedConfirmation
  }

  private collection(ref: CollectionRef): Collection {
    return this.provider.getClient(ref.connectionId).db(ref.database).collection(ref.collection)
  }
}
