import type { EjsonPayload } from '@shared/bson-serialize'
import { IPC } from '@shared/ipc-contract'
import {
  MAX_DOCUMENTS_PER_REQUEST,
  type DeleteDocumentsRequest,
  type DocumentReplacement,
  type InsertDocumentsRequest,
  type ReplaceDocumentsRequest
} from '@shared/types/documents'
import { PASTE_ID_MODES, type PasteDocumentsRequest, type PasteIdMode } from '@shared/types/paste'
import type { DocumentService } from '../services/documents/document-service'
import { invalidRequest } from './errors'
import { validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'

/** Upper bound of the typed collection name (as for names in the explorer requests). */
const MAX_CONFIRM_NAME_LENGTH = 1024

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** A JSON array of 1 to MAX_DOCUMENTS_PER_REQUEST elements (EJSON decoding happens in the service). */
function boundedArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw invalidRequest(`${field} must be an array`)
  if (value.length === 0 || value.length > MAX_DOCUMENTS_PER_REQUEST) {
    throw invalidRequest(`${field} must have 1 to ${MAX_DOCUMENTS_PER_REQUEST} elements`)
  }
  return value
}

/** A canonical EJSON document payload: a plain JSON object. */
function documentPayload(value: unknown, field: string): EjsonPayload {
  if (!isPlainObject(value)) throw invalidRequest(`${field} must be a document`)
  return value as EjsonPayload
}

export function validateInsertDocumentsRequest(raw: unknown): InsertDocumentsRequest {
  const request = plainObjectRequest(raw)
  const documents = boundedArray(request.documents, 'documents')
  documents.forEach((document, index) => documentPayload(document, `documents[${index}]`))
  return { ...validateCollectionRef(request), documents: documents as EjsonPayload }
}

export function validateReplaceDocumentsRequest(raw: unknown): ReplaceDocumentsRequest {
  const request = plainObjectRequest(raw)
  const replacements: DocumentReplacement[] = boundedArray(
    request.replacements,
    'replacements'
  ).map((value, index) => {
    if (!isPlainObject(value)) throw invalidRequest(`replacements[${index}] must be an object`)
    return {
      original: documentPayload(value.original, `replacements[${index}].original`),
      document: documentPayload(value.document, `replacements[${index}].document`)
    }
  })
  if (request.force !== undefined && typeof request.force !== 'boolean') {
    throw invalidRequest('force must be a boolean')
  }
  return {
    ...validateCollectionRef(request),
    replacements,
    ...(request.force === undefined ? {} : { force: request.force })
  }
}

export function validateDeleteDocumentsRequest(raw: unknown): DeleteDocumentsRequest {
  const request = plainObjectRequest(raw)
  const ids = boundedArray(request.ids, 'ids')
  const { confirmName } = request
  if (
    confirmName !== undefined &&
    (typeof confirmName !== 'string' || confirmName.length > MAX_CONFIRM_NAME_LENGTH)
  ) {
    throw invalidRequest(
      `confirmName must be a string of at most ${MAX_CONFIRM_NAME_LENGTH} characters`
    )
  }
  return {
    ...validateCollectionRef(request),
    ids: ids as EjsonPayload,
    ...(confirmName === undefined ? {} : { confirmName })
  }
}

export function validatePasteDocumentsRequest(raw: unknown): PasteDocumentsRequest {
  const request = plainObjectRequest(raw)
  const documents = boundedArray(request.documents, 'documents')
  documents.forEach((document, index) => documentPayload(document, `documents[${index}]`))
  const idMode = request.idMode
  if (typeof idMode !== 'string' || !(PASTE_ID_MODES as readonly string[]).includes(idMode)) {
    throw invalidRequest(`idMode must be one of ${PASTE_ID_MODES.join(', ')}`)
  }
  const { confirmName } = request
  if (
    confirmName !== undefined &&
    (typeof confirmName !== 'string' || confirmName.length > MAX_CONFIRM_NAME_LENGTH)
  ) {
    throw invalidRequest(
      `confirmName must be a string of at most ${MAX_CONFIRM_NAME_LENGTH} characters`
    )
  }
  return {
    ...validateCollectionRef(request),
    documents: documents as EjsonPayload,
    idMode: idMode as PasteIdMode,
    ...(confirmName === undefined ? {} : { confirmName })
  }
}

export function registerDocumentsIpc(registrar: IpcRegistrar, documents: DocumentService): void {
  registrar.handle(
    IPC.documents.insert,
    (request) => documents.insert(request),
    validateInsertDocumentsRequest
  )
  registrar.handle(
    IPC.documents.replace,
    (request) => documents.replace(request),
    validateReplaceDocumentsRequest
  )
  registrar.handle(
    IPC.documents.delete,
    (request) => documents.delete(request),
    validateDeleteDocumentsRequest
  )
  registrar.handle(
    IPC.documents.paste,
    (request) => documents.paste(request),
    validatePasteDocumentsRequest
  )
}
