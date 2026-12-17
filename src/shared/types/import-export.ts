/**
 * Import / export and background jobs (features/import-export.md, PROJECT.md §8).
 *
 * Exports and imports run in main as jobs: the start channels return a job id at once and
 * progress arrives as `jobs:changed` events. Query, projection, sort and pipeline stages are
 * the texts typed by the user (shell syntax); main parses them again. Documents of a
 * "this page only" export cross IPC as canonical EJSON.
 */
import type { WriteErrorDetails } from './write-errors'
import type { EjsonPayload } from '../bson-serialize'
import type { AggregationOptionsText, PipelineStageText } from './aggregation'
import type { ReadPreferenceMode } from './connection'
import type { QueryText } from './query'

/** Formats that can be imported (and exported). */
export const DATA_FORMATS = ['json', 'ndjson', 'csv', 'bson'] as const
export type DataFormat = (typeof DATA_FORMATS)[number]

/** Formats that can be exported: the data formats plus Excel workbooks (export only). */
export const EXPORT_FORMATS = [...DATA_FORMATS, 'xlsx'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

/** Compression of exported files: none, gzip (`.gz`) or a zip archive (`.zip`). */
export const COMPRESSIONS = ['none', 'gzip', 'zip'] as const
export type Compression = (typeof COMPRESSIONS)[number]

/** Compressions offered for a format: an Excel workbook is already a zip, so no gzip. */
export function compressionsFor(format: ExportFormat): readonly Compression[] {
  return format === 'xlsx' ? ['none', 'zip'] : COMPRESSIONS
}

/** Extended JSON flavour of JSON / NDJSON exports. */
export const EJSON_MODES = ['relaxed', 'canonical'] as const
export type EjsonMode = (typeof EJSON_MODES)[number]

export const CSV_DELIMITERS = [',', ';', '\t', '|'] as const
export type CsvDelimiter = (typeof CSV_DELIMITERS)[number]

/** How dates are written in CSV cells. */
export const CSV_DATE_FORMATS = ['iso', 'epochMillis'] as const
export type CsvDateFormat = (typeof CSV_DATE_FORMATS)[number]

/** Largest number of fields of a CSV or Excel export. */
export const MAX_CSV_FIELDS = 2000
/** Most characters of an Excel cell: longer texts are cut (features/import-export.md). */
export const EXCEL_MAX_CELL_CHARS = 32_767

/** Largest number of namespaces of one export. */
export const MAX_EXPORT_NAMESPACES = 2000
/** Largest number of documents of a "this page only" export. */
export const MAX_EXPORT_DOCUMENTS = 10_000

export interface ExportOptions {
  /** JSON / NDJSON: relaxed (readable) or canonical (exact types). */
  ejson: EjsonMode
  /** JSON array: indent by 2 spaces. */
  pretty: boolean
  /** CSV / Excel: dotted field paths, in order; empty = taken from the first documents. */
  fields: string[]
  delimiter: CsvDelimiter
  /** CSV: first row with the field names. */
  header: boolean
  /** CSV / Excel: sub-documents as dotted columns (otherwise one JSON cell). */
  flatten: boolean
  dates: CsvDateFormat
  /** BSON: also write `<collection>.metadata.json` (indexes and options). */
  metadata: boolean
  /**
   * `gzip`: each file gzipped (`.gz`); `zip`: the file(s) in one zip archive. Excel
   * workbooks: `none` or `zip` only.
   */
  compression: Compression
}

export const DEFAULT_EXPORT_OPTIONS: Readonly<ExportOptions> = {
  ejson: 'relaxed',
  pretty: false,
  fields: [],
  delimiter: ',',
  header: true,
  flatten: true,
  dates: 'iso',
  metadata: true,
  compression: 'none'
}

export interface Namespace {
  database: string
  collection: string
}

/** What an export reads. */
export type ExportSource =
  /**
   * One or more collections (or views). `query` applies only when there is exactly one
   * namespace (find with filter, projection, sort, skip, limit).
   */
  | { kind: 'namespaces'; namespaces: Namespace[]; query?: QueryText }
  /** An aggregation pipeline (enabled stages; `$out` / `$merge` refused). */
  | {
      kind: 'aggregation'
      database: string
      collection: string
      stages: PipelineStageText[]
      options?: AggregationOptionsText
    }
  /** Documents already in the renderer ("this page only", SmartShell results). */
  | { kind: 'documents'; database: string; collection: string; documents: EjsonPayload }

/**
 * Where an export goes. Desktop: a path chosen in a native dialog (main refuses paths that
 * were not); `folder` and `zip` use the mongodump layout `<database>/<collection>.<ext>`.
 * Server mode: `download` (a temporary file, then a download link in the job result).
 */
export type ExportTarget =
  | { kind: 'file'; path: string }
  | { kind: 'folder'; path: string }
  | { kind: 'zip'; path: string }
  | { kind: 'download' }

export interface ExportRequest {
  connectionId: string
  source: ExportSource
  format: ExportFormat
  options: ExportOptions
  target: ExportTarget
  readPreference?: ReadPreferenceMode
}

export interface ExportPreviewRequest {
  connectionId: string
  source: ExportSource
  format: ExportFormat
  options: ExportOptions
  readPreference?: ReadPreferenceMode
}

export interface ExportPreviewResponse {
  /**
   * The first documents in the chosen format (BSON: canonical Extended JSON of the first;
   * Excel: the cells as tab-separated text).
   */
  text: string
  /** Number of documents in the preview. */
  documents: number
}

/** A file to import: a dialog-chosen path (desktop) or an uploaded file (server mode). */
export type FileRef = { kind: 'path'; path: string } | { kind: 'upload'; id: string }

export const IMPORT_MODES = ['insert', 'upsert', 'dropInsert'] as const
export type ImportMode = (typeof IMPORT_MODES)[number]

export const CSV_TYPE_MODES = ['string', 'infer'] as const
export type CsvTypeMode = (typeof CSV_TYPE_MODES)[number]

/** How a file is read (preview and import). */
export interface ImportParseOptions {
  /** CSV delimiter, or `auto` (detected from the first line). */
  delimiter: CsvDelimiter | 'auto'
  /** CSV: the first row has the field names (otherwise `field1`, `field2`…). */
  header: boolean
  /** CSV: keep every value as text, or detect numbers, booleans, dates, ObjectIds… */
  types: CsvTypeMode
  /** CSV: leave out empty cells (otherwise they become empty strings / null). */
  ignoreEmpty: boolean
}

export interface ImportOptions extends ImportParseOptions {
  mode: ImportMode
  /** Upsert: the fields that identify a document (default `_id`). */
  upsertKeys: string[]
  /** Stop at the first failing document (job fails) instead of continuing. */
  stopOnError: boolean
  /** BSON: create the indexes of the metadata file after the documents. */
  restoreIndexes: boolean
}

export const DEFAULT_IMPORT_OPTIONS: Readonly<ImportOptions> = {
  delimiter: 'auto',
  header: true,
  types: 'infer',
  ignoreEmpty: true,
  mode: 'insert',
  upsertKeys: ['_id'],
  stopOnError: false,
  restoreIndexes: true
}

export const MAX_UPSERT_KEYS = 32

export interface ImportRequest {
  connectionId: string
  database: string
  collection: string
  file: FileRef
  /**
   * BSON: the metadata file with the indexes. Desktop: when absent, a
   * `<name>.metadata.json[.gz]` next to the file is used.
   */
  metadataFile?: FileRef
  /** A zip file: the entry to import (needed when the zip holds several importable files). */
  entry?: string
  format: DataFormat
  options: ImportOptions
  /** `dropInsert` on connections with typed confirmation: the collection name. */
  confirmName?: string
}

export interface ImportPreviewRequest {
  file: FileRef
  /** A zip file: the entry to read. */
  entry?: string
  format: DataFormat
  options: ImportParseOptions
}

export interface ImportPreviewResponse {
  /** The first documents as they would be inserted (canonical EJSON array). */
  documents: EjsonPayload
  /** CSV: the column names (dotted paths); other formats: the first documents' fields. */
  fields: string[]
  /** CSV with `auto`: the delimiter found. */
  delimiter?: CsvDelimiter
  /** The first problem met while reading the preview, if any. */
  error?: JobDocumentError
  /** File size in bytes, when known. */
  size?: number
  /** A zip file: its importable entries (supported extensions), in archive order. */
  entries?: string[]
  /** A zip file: the entry read for the preview (absent when one must be chosen). */
  entry?: string
}

export interface StartJobResponse {
  jobId: string
}

export type JobKind = 'export' | 'import'
export type JobState = 'running' | 'done' | 'failed' | 'cancelled'

export interface JobProgress {
  /** Documents read (export) or processed (import) so far. */
  documents: number
  /** Bytes written (export, uncompressed) or read from the file (import). */
  bytes: number
  /** Export: expected number of documents, when known. */
  totalDocuments?: number
  /** Import: file size, when known. */
  totalBytes?: number
  /** Moving average over the last seconds. */
  docsPerSecond: number
  /** Seconds left, when a total is known. */
  etaSeconds?: number
  /** Namespace being exported (`database.collection`). */
  current?: string
  /** 1-based index of the namespace being exported, and their number. */
  step?: number
  steps?: number
}

/** A document that could not be read or written. */
export interface JobDocumentError {
  /** 1-based number of the document in the file or result. */
  index: number
  /** 1-based line in the file (NDJSON, CSV), when known. */
  line?: number
  /** i18n code (namespace `errors`) for Mongrove's own errors. */
  code?: string
  /** MongoDB's message for write errors; a short English message otherwise. */
  message: string
  /** Write errors: duplicate key index and value, or validation `errInfo`. */
  details?: WriteErrorDetails
}

/** Largest number of document errors kept per job. */
export const MAX_JOB_ERRORS = 100

export interface JobDownload {
  /** Random token of `GET /api/transfers/download/<token>` (server mode). */
  token: string
  fileName: string
  size: number
  /** ISO date after which the file is deleted. */
  expiresAt: string
}

export interface JobResult {
  /** Export: documents written; import: documents read from the file. */
  documents: number
  inserted?: number
  upserted?: number
  matched?: number
  modified?: number
  failed?: number
  errors: JobDocumentError[]
  /** More errors happened than `errors` holds. */
  errorsTruncated: boolean
  /** Export: files written (names relative to the target folder or zip). */
  files: string[]
  /** Import with restore indexes: indexes created / failed. */
  indexesCreated?: number
  indexErrors?: string[]
  /** Server mode export: the download. */
  download?: JobDownload
  /** Excel export: worksheets written (more than one when a sheet is full). */
  sheets?: number
  /** Excel export: cells cut to Excel's limit of 32,767 characters. */
  truncatedCells?: number
}

export interface JobInfo {
  id: string
  kind: JobKind
  /** Imports use the data formats only. */
  format: ExportFormat
  connectionId: string
  /** Namespaces involved (`database.collection`), at most 20; `namespaceCount` is the total. */
  namespaces: string[]
  namespaceCount: number
  /** What the export reads: collections, a query, a pipeline or given documents. */
  sourceKind: 'namespaces' | 'query' | 'aggregation' | 'documents' | 'file'
  /** Desktop: the file or folder written / read (base name); server: the file name. */
  target: string
  state: JobState
  /** ISO dates. */
  startedAt: string
  finishedAt?: string
  progress: JobProgress
  result?: JobResult
  /** Failed jobs: an i18n code (namespace `errors`) or a MongoDB message. */
  error?: { code: string; message: string }
}

export interface JobIdRequest {
  jobId: string
}

export interface JobRemovedEvent {
  jobId: string
}

/** Most finished jobs kept per owner (oldest removed first). */
export const MAX_FINISHED_JOBS = 50
/** Most jobs running at the same time per owner. */
export const MAX_RUNNING_JOBS = 4

/** Native save dialog for an export. */
export interface SaveFileRequest {
  /** Suggested file name (no folder). */
  defaultName: string
  /** Filter of the dialog. */
  format: ExportFormat | 'zip'
}

/** Error codes (i18n keys, namespace `errors`). */
export const IMPORT_EXPORT_ERROR_CODES = {
  /** A desktop path that was not chosen in a dialog of this session. */
  pathNotAllowed: 'errors:importExport.pathNotAllowed',
  /** The file cannot be read or written. */
  fileUnreadable: 'errors:importExport.fileUnreadable',
  fileNotWritable: 'errors:importExport.fileNotWritable',
  /** The uploaded file does not exist (expired, or another user's). */
  uploadNotFound: 'errors:importExport.uploadNotFound',
  invalidJson: 'errors:importExport.invalidJson',
  invalidBson: 'errors:importExport.invalidBson',
  invalidCsv: 'errors:importExport.invalidCsv',
  /** A JSON value that is not a document (a number, a string…). */
  notADocument: 'errors:importExport.notADocument',
  /** Upsert: the document lacks one of the key fields. */
  missingKey: 'errors:importExport.missingKey',
  /** The file has no document. */
  emptyFile: 'errors:importExport.emptyFile',
  /** Drop then insert on a typed-confirmation connection without the collection name. */
  confirmationRequired: 'errors:importExport.confirmationRequired',
  tooManyJobs: 'errors:importExport.tooManyJobs',
  /** An option or source that this runtime does not support (e.g. a path in server mode). */
  notSupported: 'errors:importExport.notSupported',
  /** The job was cancelled. */
  cancelled: 'errors:importExport.cancelled',
  /** A zip to import holds no file of a supported format. */
  zipNoEntry: 'errors:importExport.zipNoEntry',
  /** A zip to import holds several files: one must be chosen. */
  zipEntryRequired: 'errors:importExport.zipEntryRequired',
  /** The chosen entry is not in the zip (or is encrypted / uses an unknown compression). */
  zipEntryUnreadable: 'errors:importExport.zipEntryUnreadable',
  /** An Excel export with more columns than a worksheet holds (16,384). */
  tooManyColumns: 'errors:importExport.tooManyColumns'
} as const

/** Format from a file name (`.json`, `.ndjson`, `.jsonl`, `.csv`, `.tsv`, `.bson`, +`.gz`). */
export function formatFromFileName(name: string): DataFormat | null {
  const lower = name.toLowerCase().replace(/\.gz$/, '')
  if (lower.endsWith('.ndjson') || lower.endsWith('.jsonl')) return 'ndjson'
  if (lower.endsWith('.json')) return 'json'
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) return 'csv'
  if (lower.endsWith('.bson')) return 'bson'
  return null
}

/** File extension of a format (without the dot and without `.gz`). */
export function extensionOf(format: ExportFormat): string {
  return format
}

/** Collection name suggested for an imported file: its base name without extensions. */
export function collectionNameFromFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name
  return base
    .replace(/\.(gz|zip)$/i, '')
    .replace(/\.metadata\.json$/i, '')
    .replace(/\.(json|ndjson|jsonl|csv|tsv|txt|bson)$/i, '')
}
