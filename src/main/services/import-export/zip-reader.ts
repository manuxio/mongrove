/**
 * Zip files to import (features/import-export.md, "Zip files"): the entries with a supported
 * extension are listed from the central directory, and one entry is streamed (inflated on
 * the fly, CRC and sizes checked by `yauzl`); nothing is extracted to disk or memory.
 */
import { open } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { IMPORT_EXPORT_ERROR_CODES, formatFromFileName } from '@shared/types/import-export'
import { IpcRequestError } from '../../ipc/errors'

/** Largest metadata entry or file read in memory (BSON indexes and options). */
export const MAX_METADATA_BYTES = 16 * 1024 * 1024
/**
 * Most entries a zip to import may hold: the central directory is read into memory, so an
 * archive with millions of (tiny) entries is refused before it is walked.
 */
export const MAX_ZIP_ENTRIES = 10_000
/** Most importable entry names returned to the client for the entry picker. */
export const MAX_LISTED_ENTRIES = 1000

/** Whether a file starts with a zip signature (local header, or an empty archive). */
export async function isZipFile(path: string): Promise<boolean> {
  const handle = await open(path, 'r')
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(4), 0, 4, 0)
    if (bytesRead < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) return false
    return (buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06)
  } finally {
    await handle.close()
  }
}

/** An entry that can be imported: a data file of a supported format (not BSON metadata). */
export function isImportableEntry(name: string): boolean {
  if (name.endsWith('/') || name.startsWith('__MACOSX/')) return false
  if (/\.metadata\.json(\.gz)?$/i.test(name)) return false
  return formatFromFileName(name) !== null
}

function unreadable(message: string): IpcRequestError {
  return new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.zipEntryUnreadable, message)
}

/** An open zip and its entries (central directory order). */
export interface OpenZip {
  zip: ZipFile
  entries: Entry[]
  close(): void
}

function tooManyEntries(max: number): IpcRequestError {
  return new IpcRequestError(
    IMPORT_EXPORT_ERROR_CODES.fileUnreadable,
    `The zip holds more than ${max} entries`
  )
}

export async function openZip(path: string, maxEntries = MAX_ZIP_ENTRIES): Promise<OpenZip> {
  let zip: ZipFile
  try {
    zip = await yauzl.openPromise(path, { lazyEntries: true, autoClose: false })
  } catch (error) {
    throw new IpcRequestError(
      IMPORT_EXPORT_ERROR_CODES.fileUnreadable,
      error instanceof Error ? error.message : 'Not a zip file'
    )
  }
  // The count of the end of central directory record: refused before reading any entry.
  if (zip.entryCount > maxEntries) {
    zip.close()
    throw tooManyEntries(maxEntries)
  }
  const entries: Entry[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('entry', (entry: Entry) => {
        entries.push(entry)
        // The declared count is checked above; this guards against a lying record.
        if (entries.length > maxEntries) {
          reject(tooManyEntries(maxEntries))
          return
        }
        zip.readEntry()
      })
      zip.once('end', () => resolve())
      zip.once('error', reject)
      zip.readEntry()
    })
  } catch (error) {
    zip.close()
    if (error instanceof IpcRequestError) throw error
    throw new IpcRequestError(
      IMPORT_EXPORT_ERROR_CODES.fileUnreadable,
      error instanceof Error ? error.message : 'Invalid zip file'
    )
  }
  let closed = false
  return {
    zip,
    entries,
    close: () => {
      if (closed) return
      closed = true
      zip.close()
    }
  }
}

/** Names of the importable entries of an open zip (at most `MAX_LISTED_ENTRIES`). */
export function importableEntries(zip: OpenZip, max = MAX_LISTED_ENTRIES): string[] {
  const names: string[] = []
  for (const entry of zip.entries) {
    if (!isImportableEntry(entry.fileName)) continue
    names.push(entry.fileName)
    if (names.length >= max) break
  }
  return names
}

/**
 * The entry to import: the one asked for (it must exist), or the only importable one.
 * Throws `zipNoEntry` / `zipEntryRequired` otherwise.
 */
export function chooseEntry(zip: OpenZip, wanted: string | undefined): Entry {
  if (wanted !== undefined) {
    const entry = zip.entries.find((candidate) => candidate.fileName === wanted)
    if (!entry || entry.fileName.endsWith('/')) throw unreadable('No such entry in the zip')
    return entry
  }
  const importable = zip.entries.filter((entry) => isImportableEntry(entry.fileName))
  if (importable.length === 0) {
    throw new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.zipNoEntry, 'No importable file in the zip')
  }
  if (importable.length > 1) {
    throw new IpcRequestError(
      IMPORT_EXPORT_ERROR_CODES.zipEntryRequired,
      'Choose the file to import in the zip'
    )
  }
  return importable[0] as Entry
}

/** The inflated bytes of an entry, as a stream; the zip closes when the stream does. */
export async function openEntryStream(zip: OpenZip, entry: Entry): Promise<Readable> {
  if (entry.isEncrypted() || !entry.canDecodeFileData()) {
    throw unreadable('Encrypted or unsupported compression')
  }
  try {
    const stream = await zip.zip.openReadStreamPromise(entry)
    stream.once('close', () => zip.close())
    return stream
  } catch (error) {
    throw unreadable(error instanceof Error ? error.message : 'Cannot read the entry')
  }
}

/** The whole content of a small entry (BSON metadata), or null when it is not there. */
export async function readEntryBytes(path: string, name: string): Promise<Buffer | null> {
  const zip = await openZip(path)
  try {
    const entry = zip.entries.find((candidate) => candidate.fileName === name)
    if (!entry || entry.uncompressedSize > MAX_METADATA_BYTES) return null
    const stream = await zip.zip.openReadStreamPromise(entry)
    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      // yauzl checks the declared size too; the bound does not depend on it.
      total += chunk.length
      if (total > MAX_METADATA_BYTES) {
        stream.destroy()
        return null
      }
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  } finally {
    zip.close()
  }
}

/** The metadata entry next to a BSON entry: `a/x.bson[.gz]` → `a/x.metadata.json[.gz]`. */
export function metadataEntryCandidates(entry: string): string[] {
  const stripped = entry.replace(/\.gz$/i, '').replace(/\.bson$/i, '')
  return [`${stripped}.metadata.json`, `${stripped}.metadata.json.gz`]
}
