/**
 * Import / export (features/import-export.md, PROJECT.md §8): starts jobs in the
 * `JobManager` and answers previews. Electron-free; the desktop app and server mode plug in
 * their own `FilePorts` (dialog-chosen paths, or uploads and downloads) and MongoDB clients.
 */
import { stat } from 'node:fs/promises'
import { EJSON, type Document } from 'bson'
import { toIpc } from '@shared/bson-serialize'
import {
  IMPORT_EXPORT_ERROR_CODES,
  extensionOf,
  type ExportPreviewRequest,
  type ExportPreviewResponse,
  type ExportRequest,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportRequest,
  type JobDocumentError,
  type StartJobResponse
} from '@shared/types/import-export'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { toQueryError } from '../query/mongo-errors'
import { collectPaths, valueAtPath } from './csv-values'
import { runExport } from './export-job'
import { exportUnits, type ExportUnit } from './export-sources'
import { safeFileName, siblingMetadataPath } from './file-names'
import type { FilePorts, InputFile } from './file-ports'
import { indexesOfMetadata, openInput, readIndexMetadata, runImport } from './import-job'
import type { JobManager, JobOwner } from './job-manager'
import { readDocuments, type ReaderInfo } from './readers'
import { createWriter, MemorySink } from './writers'
import { excelCell, previewText } from './xlsx-values'
import type { XlsxLimits } from './xlsx-writer'
import {
  chooseEntry,
  importableEntries,
  isZipFile,
  metadataEntryCandidates,
  openZip,
  readEntryBytes
} from './zip-reader'

export interface ImportExportServiceOptions {
  jobs: JobManager
  files: FilePorts
  /** The MongoDB clients the owner may use (server mode: the user's shared connections). */
  providerFor: (owner: JobOwner) => ClientProvider
  /** Whether drop-then-insert needs the collection name typed on this connection. */
  typedConfirmationRequired: (connectionId: string) => boolean | Promise<boolean>
  /** Excel: lowered limits (tests). */
  xlsxLimits?: XlsxLimits
}

/** Documents in an export preview. */
export const EXPORT_PREVIEW_DOCUMENTS = 3
/** Documents in an import preview. */
export const IMPORT_PREVIEW_DOCUMENTS = 5
const MAX_LISTED_NAMESPACES = 20

/** Excel preview: the header and the first rows as tab-separated cells. */
function xlsxPreview(documents: Document[], fields: string[]): string {
  const lines = [fields.join('\t')]
  for (const document of documents) {
    lines.push(fields.map((path) => previewText(excelCell(valueAtPath(document, path)))).join('\t'))
  }
  return `${lines.join('\n')}\n`
}

/** Where a BSON import's indexes come from (a file, or an entry of the same zip). */
type MetadataSource = { kind: 'file'; path: string } | { kind: 'entry'; zip: string; entry: string }

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

function exportSourceKind(
  request: ExportRequest
): 'namespaces' | 'query' | 'aggregation' | 'documents' {
  if (request.source.kind === 'namespaces') return request.source.query ? 'query' : 'namespaces'
  return request.source.kind
}

export class ImportExportService {
  constructor(private readonly options: ImportExportServiceOptions) {}

  private units(owner: JobOwner, request: ExportRequest | ExportPreviewRequest): ExportUnit[] {
    const provider = this.options.providerFor(owner)
    const client = provider.getClient(request.connectionId)
    const readPreference =
      request.readPreference ?? provider.getConfig(request.connectionId).readPreference
    return exportUnits(client, request.source, readPreference)
  }

  async startExport(owner: JobOwner, request: ExportRequest): Promise<StartJobResponse> {
    const units = this.units(owner, request)
    if (units.length === 0)
      throw new IpcRequestError('errors:ipc.invalidRequest', 'Nothing to export')
    if (request.format === 'xlsx' && request.options.compression === 'gzip') {
      throw invalidRequest('An Excel workbook is already compressed: choose none or zip')
    }
    const first = units[0] as ExportUnit
    const multiFile = units.length > 1
    const gzipSuffix = request.options.compression === 'gzip' ? '.gz' : ''
    const collectionName = safeFileName(first.namespace.collection)
    const output = await this.options.files.output(request.target, owner, {
      multiFile,
      companions:
        request.format === 'bson' &&
        request.options.metadata &&
        request.source.kind === 'namespaces',
      zip: request.options.compression === 'zip',
      fileName: `${collectionName}.${extensionOf(request.format)}${gzipSuffix}`,
      baseName: multiFile ? safeFileName(first.namespace.database) : collectionName
    })
    const namespaces = units.map(
      (unit) => `${unit.namespace.database}.${unit.namespace.collection}`
    )
    const job = this.options.jobs.start(
      owner,
      {
        kind: 'export',
        format: request.format,
        connectionId: request.connectionId,
        namespaces: namespaces.slice(0, MAX_LISTED_NAMESPACES),
        namespaceCount: namespaces.length,
        sourceKind: exportSourceKind(request),
        target: output.displayName
      },
      {
        run: (context) =>
          runExport(
            {
              units,
              format: request.format,
              options: request.options,
              output,
              ...(this.options.xlsxLimits ? { xlsxLimits: this.options.xlsxLimits } : {})
            },
            context
          ),
        ...(output.cleanup ? { cleanup: () => output.cleanup?.() ?? Promise.resolve() } : {})
      }
    )
    return { jobId: job.id }
  }

  /** The first documents in the chosen format, written by the export's own writer. */
  async previewExport(
    owner: JobOwner,
    request: ExportPreviewRequest
  ): Promise<ExportPreviewResponse> {
    const [unit] = this.units(owner, request)
    if (!unit) return { text: '', documents: 0 }
    const source = unit.head(EXPORT_PREVIEW_DOCUMENTS)
    const documents: Document[] = []
    try {
      for await (const document of source.documents) {
        documents.push(document)
        if (documents.length >= EXPORT_PREVIEW_DOCUMENTS) break
      }
    } catch (error) {
      throw toQueryError(error)
    } finally {
      await source.close()
    }
    if (request.format === 'bson') {
      const text = documents[0]
        ? EJSON.stringify(documents[0], undefined, 2, { relaxed: false })
        : ''
      return { text, documents: documents.length }
    }
    if (request.format === 'xlsx') {
      const fields =
        request.options.fields.length > 0
          ? request.options.fields
          : collectPaths(documents, request.options.flatten)
      return { text: xlsxPreview(documents, fields), documents: documents.length }
    }
    const sink = new MemorySink()
    const writer = createWriter(
      request.format,
      { ...request.options, pretty: request.options.pretty },
      sink
    )
    for (const document of documents) await writer.write(document)
    await writer.end()
    return { text: sink.text(), documents: documents.length }
  }

  async startImport(owner: JobOwner, request: ImportRequest): Promise<StartJobResponse> {
    const provider = this.options.providerFor(owner)
    const client = provider.getClient(request.connectionId)
    if (request.options.mode === 'dropInsert') {
      const typed = await this.options.typedConfirmationRequired(request.connectionId)
      if (typed && request.confirmName !== request.collection) {
        throw new IpcRequestError(
          IMPORT_EXPORT_ERROR_CODES.confirmationRequired,
          'The collection name must be typed to confirm'
        )
      }
    }
    const file = await this.options.files.input(request.file, owner)
    const entry = await this.zipEntry(file, request.entry)
    const metadata = await this.metadataSource(owner, request, file, entry)
    const collection = client.db(request.database).collection(request.collection)
    const job = this.options.jobs.start(
      owner,
      {
        kind: 'import',
        format: request.format,
        connectionId: request.connectionId,
        namespaces: [`${request.database}.${request.collection}`],
        namespaceCount: 1,
        sourceKind: 'file',
        target: entry === undefined ? file.name : `${file.name} › ${entry}`,
        progress: { totalBytes: file.size }
      },
      {
        run: async (context) => {
          try {
            return await runImport(
              {
                collection,
                path: file.path,
                ...(entry !== undefined ? { entry } : {}),
                totalBytes: file.size,
                format: request.format,
                options: request.options,
                ...(metadata ? { indexes: () => readIndexes(metadata) } : {})
              },
              context
            )
          } finally {
            await this.options.files.inputDone?.(request.file, owner)
            if (request.metadataFile)
              await this.options.files.inputDone?.(request.metadataFile, owner)
          }
        }
      }
    )
    return { jobId: job.id }
  }

  /** A zip file: the entry to import (checked now, so a wrong choice fails at once). */
  private async zipEntry(file: InputFile, wanted: string | undefined): Promise<string | undefined> {
    if (!(await isZipFile(file.path).catch(() => false))) return undefined
    const zip = await openZip(file.path)
    try {
      return chooseEntry(zip, wanted).fileName
    } finally {
      zip.close()
    }
  }

  /**
   * BSON with restore indexes: the given metadata file; or the metadata entry next to the
   * BSON entry of the same zip; or (desktop) the file next to the BSON file.
   */
  private async metadataSource(
    owner: JobOwner,
    request: ImportRequest,
    file: InputFile,
    entry: string | undefined
  ): Promise<MetadataSource | null> {
    if (request.format !== 'bson' || !request.options.restoreIndexes) return null
    if (request.metadataFile) {
      const metadata = await this.options.files.input(request.metadataFile, owner)
      return { kind: 'file', path: metadata.path }
    }
    if (entry !== undefined) {
      const zip = await openZip(file.path)
      try {
        const names = new Set(zip.entries.map((candidate) => candidate.fileName))
        const found = metadataEntryCandidates(entry).find((name) => names.has(name))
        return found === undefined ? null : { kind: 'entry', zip: file.path, entry: found }
      } finally {
        zip.close()
      }
    }
    if (!this.options.files.siblingMetadata) return null
    for (const gzip of [false, true]) {
      const path = siblingMetadataPath(file.path, gzip)
      if (await exists(path)) return { kind: 'file', path }
    }
    return null
  }

  /** The first documents of a file as they would be imported, with their types. */
  async previewImport(
    owner: JobOwner,
    request: ImportPreviewRequest
  ): Promise<ImportPreviewResponse> {
    const file = await this.options.files.input(request.file, owner)
    let zipInfo: { entries: string[]; entry?: string } | undefined
    if (await isZipFile(file.path).catch(() => false)) {
      const zip = await openZip(file.path)
      const entries = importableEntries(zip)
      zip.close()
      zipInfo = { entries }
      // Several files and none chosen: the dialog lists them first.
      if (request.entry === undefined && entries.length > 1) {
        return { documents: toIpc([]), fields: [], size: file.size, entries }
      }
    }
    const counter = { bytes: 0 }
    const opened = await openInput(
      { path: file.path, ...(request.entry !== undefined ? { entry: request.entry } : {}) },
      counter
    ).catch((error: unknown) => {
      if (error instanceof IpcRequestError) throw error
      throw new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.fileUnreadable, 'Cannot read the file')
    })
    const stream = opened.stream
    if (zipInfo && opened.zip) zipInfo.entry = opened.zip.entry
    const documents: Document[] = []
    const info: ReaderInfo = {}
    let firstError: JobDocumentError | undefined
    let items = 0
    try {
      for await (const item of readDocuments(request.format, stream, request.options, info)) {
        items++
        if (item.kind === 'error') firstError ??= item.error
        else documents.push(item.document)
        if (documents.length >= IMPORT_PREVIEW_DOCUMENTS || items >= 50) break
      }
    } catch (error) {
      if (error instanceof IpcRequestError) {
        firstError ??= { index: items + 1, code: error.code, message: error.message }
      } else {
        throw new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.fileUnreadable, 'Cannot read the file')
      }
    } finally {
      stream.destroy()
    }
    return {
      documents: toIpc(documents),
      fields: info.fields ?? collectPaths(documents, false),
      ...(info.delimiter ? { delimiter: info.delimiter } : {}),
      ...(firstError ? { error: firstError } : {}),
      size: file.size,
      ...(zipInfo ? { entries: zipInfo.entries } : {}),
      ...(zipInfo?.entry !== undefined ? { entry: zipInfo.entry } : {})
    }
  }
}

async function readIndexes(source: MetadataSource): Promise<Document[]> {
  if (source.kind === 'file') return readIndexMetadata(source.path)
  const bytes = await readEntryBytes(source.zip, source.entry)
  if (!bytes) throw new Error('Metadata entry not found')
  return indexesOfMetadata(bytes)
}
