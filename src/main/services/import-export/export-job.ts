/**
 * Runs an export: every unit (namespace, pipeline or given documents) is streamed through
 * the format writer into its file, a folder of files or a zip (features/import-export.md).
 */
import { join } from 'node:path'
import { EJSON } from 'bson'
import {
  IMPORT_EXPORT_ERROR_CODES,
  type ExportFormat,
  type ExportOptions,
  type JobResult
} from '@shared/types/import-export'
import { IpcRequestError } from '../../ipc/errors'
import { toQueryError } from '../query/mongo-errors'
import type { ExportUnit } from './export-sources'
import { namespaceFileNames, siblingMetadataPath } from './file-names'
import type { PreparedOutput } from './file-ports'
import { JobFailure, type JobContext } from './job-manager'
import { FileSink, type ChunkSink } from './sinks'
import { createWriter } from './writers'
import type { XlsxLimits } from './xlsx-writer'
import { ZipWriter } from './zip-writer'

/** Documents between two yields to the event loop (keeps IPC and the UI responsive). */
const YIELD_EVERY = 500

/** An error of the file system (`ENOENT`, `EACCES`, `ENOSPC`…). */
export function isFileSystemError(error: unknown): error is Error & { code: string } {
  return (
    error instanceof Error &&
    typeof (error as { code?: unknown }).code === 'string' &&
    /^E[A-Z]+$/.test((error as unknown as { code: string }).code)
  )
}

export const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

interface Destination {
  /** Opens the sink of a relative file name (data or metadata). */
  open(name: string, kind: 'data' | 'metadata'): Promise<ChunkSink>
  finish(): Promise<void>
  /** Removes what was written. */
  abort(): Promise<void>
}

function fileDestination(path: string, gzip: boolean, format: ExportFormat): Destination {
  const written: FileSink[] = []
  return {
    async open(_name, kind) {
      const target = kind === 'data' ? path : siblingMetadataPath(path, gzip && format === 'bson')
      const sink = await FileSink.open(target, gzip)
      written.push(sink)
      return sink
    },
    finish: () => Promise.resolve(),
    async abort() {
      for (const sink of written) await sink.abort()
    }
  }
}

function folderDestination(folder: string, gzip: boolean): Destination {
  const written: FileSink[] = []
  return {
    async open(name) {
      const sink = await FileSink.open(join(folder, ...name.split('/')), gzip)
      written.push(sink)
      return sink
    },
    finish: () => Promise.resolve(),
    async abort() {
      for (const sink of written) await sink.abort()
    }
  }
}

async function zipDestination(path: string): Promise<Destination> {
  const zip = await ZipWriter.create(path)
  return {
    open: (name) => zip.openEntry(name),
    finish: () => zip.finish(),
    abort: () => zip.abort()
  }
}

export interface ExportJobInput {
  units: ExportUnit[]
  format: ExportFormat
  options: ExportOptions
  output: PreparedOutput
  /** Excel: lowered limits (tests). */
  xlsxLimits?: XlsxLimits
}

/** The export job body; throws `JobFailure` (cancelled / failed) after removing its output. */
export async function runExport(input: ExportJobInput, context: JobContext): Promise<JobResult> {
  const { units, format, options, output } = input
  const plan = output.plan
  // Inside a zip, files are not gzipped again.
  const gzip = options.compression === 'gzip' && plan.kind !== 'zip'
  const names = namespaceFileNames(
    units.map((unit) => unit.namespace),
    format,
    gzip
  )
  const files: string[] = []
  let documents = 0
  let bytes = 0
  let sheets = 0
  let truncatedCells = 0
  const result = (): JobResult => ({
    documents,
    errors: [],
    errorsTruncated: false,
    files,
    ...(format === 'xlsx' ? { sheets, truncatedCells } : {})
  })

  // Totals arrive in the background; the export does not wait for them.
  let totalKnown = true
  let total = 0
  void Promise.all(units.map((unit) => unit.count())).then((counts) => {
    for (const count of counts) {
      if (count === undefined) totalKnown = false
      else total += count
    }
    if (totalKnown) context.progress({ totalDocuments: total })
  })

  const destination =
    plan.kind === 'zip'
      ? await zipDestination(plan.path)
      : plan.kind === 'folder'
        ? folderDestination(plan.path, gzip)
        : fileDestination(plan.path, gzip, format)
  try {
    for (const [i, unit] of units.entries()) {
      context.throwIfCancelled()
      const name = names[i] as { data: string; metadata: string }
      const current = `${unit.namespace.database}.${unit.namespace.collection}`
      context.progress({ current, step: i + 1, steps: units.length })
      const sink = await destination.open(name.data, 'data')
      const writer = createWriter(format, options, sink, {
        sheetName: unit.namespace.collection,
        ...(input.xlsxLimits ? { xlsxLimits: input.xlsxLimits } : {})
      })
      const source = unit.open()
      const before = sink.bytes
      try {
        for await (const document of source.documents) {
          context.throwIfCancelled()
          await writer.write(document)
          documents++
          if (documents % YIELD_EVERY === 0) await yieldToEventLoop()
          context.progress({ documents, bytes: bytes + (sink.bytes - before) })
        }
        await writer.end()
        const summary = writer.summary?.()
        if (summary) {
          sheets += summary.sheets
          truncatedCells += summary.truncatedCells
        }
      } finally {
        await source.close()
      }
      await sink.close()
      bytes += sink.bytes - before
      files.push(name.data)
      context.progress({ documents, bytes })

      if (format === 'bson' && options.metadata) {
        const metadata = await unit.metadata().catch(() => null)
        if (metadata) {
          const metaSink = await destination.open(name.metadata, 'metadata')
          await metaSink.write(Buffer.from(EJSON.stringify(metadata, { relaxed: false })))
          await metaSink.close()
          files.push(name.metadata)
        }
      }
    }
    await destination.finish()
  } catch (error) {
    await destination.abort()
    await output.discard?.()
    if (context.signal.aborted) {
      throw new JobFailure(IMPORT_EXPORT_ERROR_CODES.cancelled, 'Job cancelled', result())
    }
    if (error instanceof JobFailure) throw error
    const safe = toQueryError(error)
    if (safe instanceof IpcRequestError) throw new JobFailure(safe.code, safe.message, result())
    if (isFileSystemError(error)) {
      throw new JobFailure(IMPORT_EXPORT_ERROR_CODES.fileNotWritable, error.message, result())
    }
    throw error
  }
  const done = result()
  const download = await output.complete?.(bytes)
  if (download) done.download = download
  return done
}
