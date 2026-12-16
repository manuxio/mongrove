/**
 * IPC of import / export and jobs (features/import-export.md). The validators are shared by
 * the desktop app and server mode; the handlers take the job owner from the runtime.
 */
import { IPC } from '@shared/ipc-contract'
import type { EjsonPayload } from '@shared/bson-serialize'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import {
  COMPRESSIONS,
  CSV_DATE_FORMATS,
  CSV_DELIMITERS,
  CSV_TYPE_MODES,
  DATA_FORMATS,
  EJSON_MODES,
  EXPORT_FORMATS,
  IMPORT_MODES,
  MAX_CSV_FIELDS,
  MAX_EXPORT_NAMESPACES,
  MAX_UPSERT_KEYS,
  type Compression,
  type CsvDelimiter,
  type DataFormat,
  type ExportFormat,
  type ExportOptions,
  type ExportPreviewRequest,
  type ExportRequest,
  type ExportSource,
  type ExportTarget,
  type FileRef,
  type ImportOptions,
  type ImportParseOptions,
  type ImportPreviewRequest,
  type ImportRequest,
  type JobIdRequest,
  type Namespace,
  type SaveFileRequest
} from '@shared/types/import-export'
import { MAX_PIPELINE_STAGES } from '@shared/types/aggregation'
import type { ImportExportService } from '../services/import-export/import-export-service'
import type { JobManager, JobOwner } from '../services/import-export/job-manager'
import { validateAggregationStages, validateAggregationOptions } from './aggregation'
import { invalidRequest } from './errors'
import { requireName } from './explorer'
import { noRequest, plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'
import { validateQueryText } from './query'

const MAX_PATH_LENGTH = 4096
const MAX_FIELD_LENGTH = 1024
const MAX_ID_LENGTH = 100
/** Upper bound of the typed collection name (as for names in the explorer requests). */
const MAX_CONFIRM_NAME_LENGTH = 1024
/** Upper bound of a "this page only" payload's JSON (documents already on screen). */
const MAX_DOCUMENTS_JSON = 64 * 1024 * 1024
/** Upper bound of a zip entry name. */
const MAX_ENTRY_LENGTH = 4096

function oneOf<T extends string>(values: readonly T[], value: unknown, field: string): T {
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    throw invalidRequest(`${field} must be one of ${values.join(', ')}`)
  }
  return value as T
}

function flag(request: Record<string, unknown>, field: string): boolean {
  const value = request[field]
  if (typeof value !== 'boolean') throw invalidRequest(`${field} must be a boolean`)
  return value
}

function stringList(raw: unknown, field: string, max: number): string[] {
  if (!Array.isArray(raw) || raw.length > max) {
    throw invalidRequest(`${field} must be an array of at most ${max} strings`)
  }
  return (raw as unknown[]).map((value) => {
    if (typeof value !== 'string' || value === '' || value.length > MAX_FIELD_LENGTH) {
      throw invalidRequest(`${field} must hold non-empty strings`)
    }
    return value
  })
}

function readPreference(request: Record<string, unknown>): { readPreference?: ReadPreferenceMode } {
  if (request['readPreference'] === undefined) return {}
  return {
    readPreference: oneOf(READ_PREFERENCE_MODES, request['readPreference'], 'readPreference')
  }
}

/**
 * Compression of the export: `compression`, or the boolean `gzip` of the first version
 * (`true` → gzip) sent by an older client.
 */
function compressionOf(options: Record<string, unknown>): Compression {
  if (options['compression'] === undefined && typeof options['gzip'] === 'boolean') {
    return options['gzip'] ? 'gzip' : 'none'
  }
  return oneOf(COMPRESSIONS, options['compression'], 'options.compression')
}

export function validateExportOptions(raw: unknown): ExportOptions {
  const options = plainObjectRequest(raw)
  return {
    ejson: oneOf(EJSON_MODES, options['ejson'], 'options.ejson'),
    pretty: flag(options, 'pretty'),
    fields: stringList(options['fields'], 'options.fields', MAX_CSV_FIELDS),
    delimiter: oneOf<CsvDelimiter>(CSV_DELIMITERS, options['delimiter'], 'options.delimiter'),
    header: flag(options, 'header'),
    flatten: flag(options, 'flatten'),
    dates: oneOf(CSV_DATE_FORMATS, options['dates'], 'options.dates'),
    metadata: flag(options, 'metadata'),
    compression: compressionOf(options)
  }
}

function validateNamespace(raw: unknown): Namespace {
  const namespace = plainObjectRequest(raw)
  return {
    database: requireName(namespace, 'database'),
    collection: requireName(namespace, 'collection')
  }
}

function validateDocumentsPayload(raw: unknown): EjsonPayload {
  if (!Array.isArray(raw)) throw invalidRequest('source.documents must be an array')
  // A cheap size bound: the payload is plain JSON (canonical EJSON).
  if (JSON.stringify(raw).length > MAX_DOCUMENTS_JSON) {
    throw invalidRequest('source.documents is too large')
  }
  return raw as EjsonPayload
}

export function validateExportSource(raw: unknown): ExportSource {
  const source = plainObjectRequest(raw)
  switch (source['kind']) {
    case 'namespaces': {
      const list = source['namespaces']
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_EXPORT_NAMESPACES) {
        throw invalidRequest(`source.namespaces must hold 1 to ${MAX_EXPORT_NAMESPACES} namespaces`)
      }
      const namespaces = (list as unknown[]).map(validateNamespace)
      if (source['query'] === undefined) return { kind: 'namespaces', namespaces }
      if (namespaces.length !== 1) throw invalidRequest('A query applies to one collection only')
      return { kind: 'namespaces', namespaces, query: validateQueryText(source['query']) }
    }
    case 'aggregation': {
      const stages = source['stages']
      if (!Array.isArray(stages) || stages.length > MAX_PIPELINE_STAGES) {
        throw invalidRequest(`stages must be an array of at most ${MAX_PIPELINE_STAGES} stages`)
      }
      return {
        kind: 'aggregation',
        database: requireName(source, 'database'),
        collection: requireName(source, 'collection'),
        stages: validateAggregationStages(stages),
        ...(source['options'] === undefined
          ? {}
          : { options: validateAggregationOptions(source['options']) })
      }
    }
    case 'documents':
      return {
        kind: 'documents',
        database: requireName(source, 'database'),
        collection: requireName(source, 'collection'),
        documents: validateDocumentsPayload(source['documents'])
      }
    default:
      throw invalidRequest('source.kind is not valid')
  }
}

function validatePath(raw: Record<string, unknown>): string {
  return requireName(raw, 'path', MAX_PATH_LENGTH)
}

export function validateExportTarget(raw: unknown): ExportTarget {
  const target = plainObjectRequest(raw)
  switch (target['kind']) {
    case 'file':
    case 'folder':
    case 'zip':
      return { kind: target['kind'], path: validatePath(target) }
    case 'download':
      return { kind: 'download' }
    default:
      throw invalidRequest('target.kind is not valid')
  }
}

export function validateExportPreviewRequest(raw: unknown): ExportPreviewRequest {
  const request = plainObjectRequest(raw)
  return {
    connectionId: requireName(request, 'connectionId'),
    source: validateExportSource(request['source']),
    format: oneOf<ExportFormat>(EXPORT_FORMATS, request['format'], 'format'),
    options: validateExportOptions(request['options']),
    ...readPreference(request)
  }
}

export function validateExportRequest(raw: unknown): ExportRequest {
  const request = plainObjectRequest(raw)
  return {
    ...validateExportPreviewRequest(request),
    target: validateExportTarget(request['target'])
  }
}

export function validateFileRef(raw: unknown): FileRef {
  const ref = plainObjectRequest(raw)
  if (ref['kind'] === 'path') return { kind: 'path', path: validatePath(ref) }
  if (ref['kind'] === 'upload') return { kind: 'upload', id: requireName(ref, 'id', MAX_ID_LENGTH) }
  throw invalidRequest('file.kind is not valid')
}

function entryOf(request: Record<string, unknown>): { entry?: string } {
  if (request['entry'] === undefined) return {}
  return { entry: requireName(request, 'entry', MAX_ENTRY_LENGTH) }
}

function validateParseOptions(options: Record<string, unknown>): ImportParseOptions {
  return {
    delimiter:
      options['delimiter'] === 'auto'
        ? 'auto'
        : oneOf<CsvDelimiter>(CSV_DELIMITERS, options['delimiter'], 'options.delimiter'),
    header: flag(options, 'header'),
    types: oneOf(CSV_TYPE_MODES, options['types'], 'options.types'),
    ignoreEmpty: flag(options, 'ignoreEmpty')
  }
}

export function validateImportOptions(raw: unknown): ImportOptions {
  const options = plainObjectRequest(raw)
  return {
    ...validateParseOptions(options),
    mode: oneOf(IMPORT_MODES, options['mode'], 'options.mode'),
    upsertKeys: stringList(options['upsertKeys'], 'options.upsertKeys', MAX_UPSERT_KEYS),
    stopOnError: flag(options, 'stopOnError'),
    restoreIndexes: flag(options, 'restoreIndexes')
  }
}

export function validateImportRequest(raw: unknown): ImportRequest {
  const request = plainObjectRequest(raw)
  const confirmName = request['confirmName']
  if (
    confirmName !== undefined &&
    (typeof confirmName !== 'string' || confirmName.length > MAX_CONFIRM_NAME_LENGTH)
  ) {
    throw invalidRequest(`confirmName must be a string of at most ${MAX_CONFIRM_NAME_LENGTH}`)
  }
  return {
    connectionId: requireName(request, 'connectionId'),
    database: requireName(request, 'database'),
    collection: requireName(request, 'collection'),
    file: validateFileRef(request['file']),
    ...(request['metadataFile'] === undefined
      ? {}
      : { metadataFile: validateFileRef(request['metadataFile']) }),
    ...entryOf(request),
    format: oneOf<DataFormat>(DATA_FORMATS, request['format'], 'format'),
    options: validateImportOptions(request['options']),
    ...(typeof confirmName === 'string' ? { confirmName } : {})
  }
}

export function validateImportPreviewRequest(raw: unknown): ImportPreviewRequest {
  const request = plainObjectRequest(raw)
  return {
    file: validateFileRef(request['file']),
    ...entryOf(request),
    format: oneOf<DataFormat>(DATA_FORMATS, request['format'], 'format'),
    options: validateParseOptions(plainObjectRequest(request['options']))
  }
}

export function validateJobIdRequest(raw: unknown): JobIdRequest {
  return { jobId: requireName(plainObjectRequest(raw), 'jobId', MAX_ID_LENGTH) }
}

export function validateSaveFileRequest(raw: unknown): SaveFileRequest {
  const request = plainObjectRequest(raw)
  const name = request['defaultName']
  if (typeof name !== 'string' || name.length > 255) {
    throw invalidRequest('defaultName must be a string of at most 255 characters')
  }
  return {
    defaultName: name,
    format: oneOf([...EXPORT_FORMATS, 'zip'] as const, request['format'], 'format')
  }
}

export interface ImportExportIpcDeps {
  service: (event: InvokeEventLike) => ImportExportService
  jobs: JobManager
  /** The job owner of a request (desktop: `local`; server mode: the user). */
  ownerOf: (event: InvokeEventLike) => JobOwner
}

export function registerImportExportIpc(registrar: IpcRegistrar, deps: ImportExportIpcDeps): void {
  registrar.handle(
    IPC.importExport.export,
    (request, event) => deps.service(event).startExport(deps.ownerOf(event), request),
    validateExportRequest
  )
  registrar.handle(
    IPC.importExport.import,
    (request, event) => deps.service(event).startImport(deps.ownerOf(event), request),
    validateImportRequest
  )
  registrar.handle(
    IPC.importExport.previewExport,
    (request, event) => deps.service(event).previewExport(deps.ownerOf(event), request),
    validateExportPreviewRequest
  )
  registrar.handle(
    IPC.importExport.previewImport,
    (request, event) => deps.service(event).previewImport(deps.ownerOf(event), request),
    validateImportPreviewRequest
  )
  registrar.handle(
    IPC.jobs.list,
    (_request, event) => deps.jobs.list(deps.ownerOf(event)),
    noRequest
  )
  registrar.handle(
    IPC.jobs.cancel,
    ({ jobId }, event) => deps.jobs.cancel(deps.ownerOf(event), jobId),
    validateJobIdRequest
  )
  registrar.handle(
    IPC.jobs.dismiss,
    ({ jobId }, event) => deps.jobs.dismiss(deps.ownerOf(event), jobId),
    validateJobIdRequest
  )
}
