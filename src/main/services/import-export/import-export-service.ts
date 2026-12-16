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
import { IpcRequestError } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { toQueryError } from '../query/mongo-errors'
import { collectPaths } from './csv-values'
import { runExport } from './export-job'
import { exportUnits, type ExportUnit } from './export-sources'
import { safeFileName, siblingMetadataPath } from './file-names'
import type { FilePorts, InputFile } from './file-ports'
import { openInput, readIndexMetadata, runImport } from './import-job'
import type { JobManager, JobOwner } from './job-manager'
import { readDocuments, type ReaderInfo } from './readers'
import { createWriter, MemorySink } from './writers'

export interface ImportExportServiceOptions {
  jobs: JobManager
  files: FilePorts
  /** The MongoDB clients the owner may use (server mode: the user's shared connections). */
  providerFor: (owner: JobOwner) => ClientProvider
  /** Whether drop-then-insert needs the collection name typed on this connection. */
  typedConfirmationRequired: (connectionId: string) => boolean | Promise<boolean>
}

/** Documents in an export preview. */
export const EXPORT_PREVIEW_DOCUMENTS = 3
/** Documents in an import preview. */
export const IMPORT_PREVIEW_DOCUMENTS = 5
const MAX_LISTED_NAMESPACES = 20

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
    const first = units[0] as ExportUnit
    const multiFile = units.length > 1
    const gzipSuffix = request.options.gzip ? '.gz' : ''
    const collectionName = safeFileName(first.namespace.collection)
    const output = await this.options.files.output(request.target, owner, {
      multiFile,
      companions:
        request.format === 'bson' &&
        request.options.metadata &&
        request.source.kind === 'namespaces',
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
          runExport({ units, format: request.format, options: request.options, output }, context),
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
    const metadata = await this.metadataFile(owner, request, file)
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
        target: file.name,
        progress: { totalBytes: file.size }
      },
      {
        run: async (context) => {
          try {
            return await runImport(
              {
                collection,
                path: file.path,
                totalBytes: file.size,
                format: request.format,
                options: request.options,
                ...(metadata ? { indexes: () => readIndexMetadata(metadata.path) } : {})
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

  /** BSON with restore indexes: the given metadata file, or (desktop) the one next to it. */
  private async metadataFile(
    owner: JobOwner,
    request: ImportRequest,
    file: InputFile
  ): Promise<InputFile | null> {
    if (request.format !== 'bson' || !request.options.restoreIndexes) return null
    if (request.metadataFile) return this.options.files.input(request.metadataFile, owner)
    if (!this.options.files.siblingMetadata) return null
    for (const gzip of [false, true]) {
      const path = siblingMetadataPath(file.path, gzip)
      if (await exists(path)) return { path, name: path, size: 0 }
    }
    return null
  }

  /** The first documents of a file as they would be imported, with their types. */
  async previewImport(
    owner: JobOwner,
    request: ImportPreviewRequest
  ): Promise<ImportPreviewResponse> {
    const file = await this.options.files.input(request.file, owner)
    const counter = { bytes: 0 }
    const stream = await openInput(file.path, counter).catch(() => {
      throw new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.fileUnreadable, 'Cannot read the file')
    })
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
      size: file.size
    }
  }
}
