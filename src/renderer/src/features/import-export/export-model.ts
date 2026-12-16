/**
 * Pure model of the export dialog (features/import-export.md, "Export dialog"): where it was
 * opened from, the draft the user edits, the request sent to main and the file names.
 */
import { toIpc } from '@shared/bson-serialize'
import type { AggregationOptionsText, PipelineStageText } from '@shared/types/aggregation'
import type { ReadPreferenceMode } from '@shared/types/connection'
import {
  DEFAULT_EXPORT_OPTIONS,
  compressionsFor,
  extensionOf,
  type ExportFormat,
  type ExportOptions,
  type ExportPreviewRequest,
  type ExportRequest,
  type ExportSource,
  type ExportTarget,
  type Namespace
} from '@shared/types/import-export'
import type { QueryText } from '@shared/types/query'

/** Where the export dialog was opened from, with what it exports. */
export type ExportInit =
  /** Side tree / palette: a connection, a database or one collection. */
  | { origin: 'tree'; connectionId: string; database?: string; collection?: string }
  /** Query tab: the last query run, and the documents on screen. */
  | {
      origin: 'query'
      connectionId: string
      database: string
      collection: string
      query: QueryText
      page: unknown[]
      readPreference?: ReadPreferenceMode
    }
  /** Aggregation editor: the enabled stages and options, and the documents on screen. */
  | {
      origin: 'aggregation'
      connectionId: string
      database: string
      collection: string
      stages: PipelineStageText[]
      options: AggregationOptionsText
      page: unknown[]
      readPreference?: ReadPreferenceMode
    }
  /** SmartShell result: the documents shown. */
  | { origin: 'shell'; connectionId: string; database: string; documents: unknown[] }

export const EXPORT_STEPS = ['source', 'format', 'destination', 'review'] as const
export type ExportStep = (typeof EXPORT_STEPS)[number]

/** Whole result (run again on the server) or the page on screen. */
export type ResultScope = 'all' | 'page'

/** Folder or zip, for exports with several files (desktop). */
export type MultiTarget = 'folder' | 'zip'

export interface ExportDraft {
  /** Tree origin: the database whose collections are listed. */
  database: string
  /** Tree origin: checked collections of `database`. */
  collections: string[]
  /** Tree origin with one collection: optional query (shell syntax). */
  query: QueryText
  scope: ResultScope
  format: ExportFormat
  options: ExportOptions
  multiTarget: MultiTarget
  /** Desktop: the chosen file or folder. */
  path: string | null
}

export const EMPTY_QUERY: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }

export function initialDraft(init: ExportInit): ExportDraft {
  const base: ExportDraft = {
    database: '',
    collections: [],
    query: EMPTY_QUERY,
    scope: 'all',
    format: 'json',
    options: { ...DEFAULT_EXPORT_OPTIONS, fields: [] },
    multiTarget: 'folder',
    path: null
  }
  if (init.origin === 'tree') {
    return {
      ...base,
      database: init.database ?? '',
      collections: init.collection ? [init.collection] : []
    }
  }
  if (init.origin === 'shell') return { ...base, database: init.database, scope: 'page' }
  return { ...base, database: init.database, collections: [init.collection] }
}

/** The namespaces of a tree export. */
export function draftNamespaces(draft: ExportDraft): Namespace[] {
  return draft.collections.map((collection) => ({ database: draft.database, collection }))
}

/** True when the export writes one file per collection (several collections). */
export function isMultiFile(init: ExportInit, draft: ExportDraft): boolean {
  return init.origin === 'tree' && draft.collections.length > 1
}

/** The single collection the export reads, when there is exactly one. */
export function singleCollection(init: ExportInit, draft: ExportDraft): Namespace | null {
  if (init.origin === 'tree') {
    const [collection] = draft.collections
    return draft.collections.length === 1 && collection
      ? { database: draft.database, collection }
      : null
  }
  if (init.origin === 'shell') return null
  return { database: init.database, collection: init.collection }
}

function nonEmptyQuery(query: QueryText): QueryText | undefined {
  const empty =
    query.filter.trim() === '' &&
    query.projection.trim() === '' &&
    query.sort.trim() === '' &&
    query.skip === 0 &&
    query.limit === 0
  return empty ? undefined : query
}

/** The documents the source reads, or null while the draft is incomplete. */
export function buildSource(init: ExportInit, draft: ExportDraft): ExportSource | null {
  switch (init.origin) {
    case 'tree': {
      if (draft.database === '' || draft.collections.length === 0) return null
      const query = draft.collections.length === 1 ? nonEmptyQuery(draft.query) : undefined
      return { kind: 'namespaces', namespaces: draftNamespaces(draft), ...(query ? { query } : {}) }
    }
    case 'query':
      if (draft.scope === 'page') {
        return {
          kind: 'documents',
          database: init.database,
          collection: init.collection,
          documents: toIpc(init.page)
        }
      }
      return {
        kind: 'namespaces',
        namespaces: [{ database: init.database, collection: init.collection }],
        query: init.query
      }
    case 'aggregation':
      if (draft.scope === 'page') {
        return {
          kind: 'documents',
          database: init.database,
          collection: init.collection,
          documents: toIpc(init.page)
        }
      }
      return {
        kind: 'aggregation',
        database: init.database,
        collection: init.collection,
        stages: init.stages,
        options: init.options
      }
    case 'shell':
      return {
        kind: 'documents',
        database: init.database,
        collection: SHELL_COLLECTION,
        documents: toIpc(init.documents)
      }
  }
}

/** Collection name used for SmartShell results (they have no collection). */
export const SHELL_COLLECTION = 'shell'

function readPreferenceOf(init: ExportInit): { readPreference?: ReadPreferenceMode } {
  return (init.origin === 'query' || init.origin === 'aggregation') && init.readPreference
    ? { readPreference: init.readPreference }
    : {}
}

/** Formats with a column list (CSV and Excel). */
export function hasColumns(format: ExportFormat): boolean {
  return format === 'csv' || format === 'xlsx'
}

/** The options actually sent: CSV / Excel fields only when the source has one collection. */
function effectiveOptions(init: ExportInit, draft: ExportDraft): ExportOptions {
  const fields =
    hasColumns(draft.format) && singleCollection(init, draft) && draft.scope === 'all'
      ? draft.options.fields
      : []
  return { ...draft.options, fields }
}

export function buildPreviewRequest(
  init: ExportInit,
  draft: ExportDraft
): ExportPreviewRequest | null {
  const source = buildSource(init, draft)
  if (!source) return null
  return {
    connectionId: init.connectionId,
    source,
    format: draft.format,
    options: effectiveOptions(init, draft),
    ...readPreferenceOf(init)
  }
}

export function buildTarget(
  init: ExportInit,
  draft: ExportDraft,
  serverMode: boolean
): ExportTarget | null {
  if (serverMode) return { kind: 'download' }
  if (!draft.path) return null
  if (isMultiFile(init, draft)) return { kind: draft.multiTarget, path: draft.path }
  return { kind: 'file', path: draft.path }
}

export function buildExportRequest(
  init: ExportInit,
  draft: ExportDraft,
  serverMode: boolean
): ExportRequest | null {
  const preview = buildPreviewRequest(init, draft)
  const target = buildTarget(init, draft, serverMode)
  if (!preview || !target) return null
  return { ...preview, target }
}

/** Characters that no file system accepts in a name (control characters handled apart). */
const UNSAFE = /[<>:"/\\|?*]/g

export function safeFileName(name: string): string {
  const cleaned = [...name]
    .map((char) => (char.charCodeAt(0) < 0x20 ? '_' : char))
    .join('')
    .replace(UNSAFE, '_')
    .trim()
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'export' : cleaned
}

/** True when the single file of the export is put in a zip archive. */
export function isZipped(init: ExportInit, draft: ExportDraft): boolean {
  return !isMultiFile(init, draft) && draft.options.compression === 'zip'
}

/** Suggested name of the file (or zip) chosen in the save dialog. */
export function defaultFileName(init: ExportInit, draft: ExportDraft): string {
  if (isMultiFile(init, draft)) return `${safeFileName(draft.database)}.zip`
  const single = singleCollection(init, draft)
  const base = safeFileName(single ? single.collection : `${draft.database}-${SHELL_COLLECTION}`)
  if (draft.options.compression === 'zip') return `${base}.zip`
  const gz = draft.options.compression === 'gzip' ? '.gz' : ''
  return `${base}.${extensionOf(draft.format)}${gz}`
}

/** Filter of the save dialog: a zip, or the format's own extension. */
export function saveDialogFormat(init: ExportInit, draft: ExportDraft): ExportFormat | 'zip' {
  return isMultiFile(init, draft) || isZipped(init, draft) ? 'zip' : draft.format
}

/** Whether the step can be left with Next (and the export run at the end). */
export function stepComplete(
  step: ExportStep,
  init: ExportInit,
  draft: ExportDraft,
  serverMode: boolean
): boolean {
  switch (step) {
    case 'source':
      return buildSource(init, draft) !== null
    case 'format':
      // CSV without fields: main takes them from the first documents.
      return true
    case 'destination':
      return buildTarget(init, draft, serverMode) !== null
    case 'review':
      return buildExportRequest(init, draft, serverMode) !== null
  }
}

/**
 * Changing what the file looks like invalidates a chosen file name only on desktop single
 * files. A compression the new format does not offer (gzip for Excel) becomes none.
 */
export function withFormat(draft: ExportDraft, format: ExportFormat): ExportDraft {
  const compression = compressionsFor(format).includes(draft.options.compression)
    ? draft.options.compression
    : 'none'
  return { ...draft, format, options: { ...draft.options, compression }, path: null }
}

/** Toggles a value in a list, keeping the order of `all`. */
export function toggleIn(list: readonly string[], value: string, all: readonly string[]): string[] {
  const set = new Set(list)
  if (set.has(value)) set.delete(value)
  else set.add(value)
  return all.filter((item) => set.has(item))
}
