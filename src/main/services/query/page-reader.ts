/**
 * Reads a page of documents in groups (features/progressive-results.md): the caller pulls one
 * group at a time from an open cursor, so neither side holds more than a group in flight, and
 * the read stops when the page exceeds the size the user agreed to.
 */
import { calculateObjectSize, type Document } from 'bson'
import type { PageProgress } from '@shared/types/query'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'

/** A group ends at this size (BSON)… */
export const GROUP_BYTES = 4 * 1024 * 1024
/** …or after this time, so the first documents of a slow query show early. */
export const GROUP_MS = 500
/** An open read nobody asks about is closed after this time (the window is gone). */
export const IDLE_READ_MS = 60_000

/** The part of the driver's cursors used here. */
export interface DocumentCursor {
  next(): Promise<Document | null>
  close(): Promise<void>
}

export interface PageReaderOptions {
  /** Documents to read. */
  limit: number
  /** The cursor returns one document more than `limit` when another page follows. */
  probe: boolean
  /** Largest total size of the documents, in BSON bytes. The first one is always returned. */
  maxBytes: number
}

export interface PageGroup extends PageProgress {
  documents: Document[]
  hasMore: boolean
  /** Time spent reading so far. */
  durationMs: number
}

export class PageReader {
  private count = 0
  private bytes = 0
  private elapsed = 0

  constructor(
    private readonly cursor: DocumentCursor,
    private readonly options: PageReaderOptions
  ) {}

  /** The next group. `more` is absent once the page is complete. */
  async next(): Promise<PageGroup> {
    const { limit, probe, maxBytes } = this.options
    const started = performance.now()
    const documents: Document[] = []
    let groupBytes = 0
    const group = (hasMore: boolean, more?: PageProgress['more']): PageGroup => {
      this.elapsed += performance.now() - started
      return {
        documents,
        hasMore,
        bytes: this.bytes,
        durationMs: Math.round(this.elapsed),
        ...(more ? { more } : {})
      }
    }
    for (;;) {
      if (this.count >= limit && !probe) return group(false)
      const document = await this.cursor.next()
      if (document === null) return group(false)
      if (this.count >= limit) return group(true)
      const size = calculateObjectSize(document)
      if (this.count > 0 && this.bytes + size > maxBytes) return group(true, 'limit')
      documents.push(document)
      this.count += 1
      this.bytes += size
      groupBytes += size
      if (groupBytes >= GROUP_BYTES || performance.now() - started >= GROUP_MS) {
        return group(true, 'next')
      }
    }
  }

  async close(): Promise<void> {
    await this.cursor.close().catch(() => undefined)
  }
}

interface OpenRead {
  connectionId: string
  reader: PageReader
  busy: boolean
  timer: NodeJS.Timeout | undefined
}

/** The reads waiting for their next group, by operation id. */
export class OpenReads {
  private readonly reads = new Map<string, OpenRead>()

  /** `onIdle`: an abandoned read was closed. */
  constructor(
    private readonly onIdle: (operationId: string) => void,
    private readonly idleMs = IDLE_READ_MS
  ) {}

  has(operationId: string): boolean {
    return this.reads.has(operationId)
  }

  /** Reads the first group; the read stays open while `more` is `next`. */
  start(operationId: string, connectionId: string, reader: PageReader): Promise<PageGroup> {
    const read: OpenRead = { connectionId, reader, busy: false, timer: undefined }
    this.reads.set(operationId, read)
    return this.pull(operationId, read)
  }

  async next(operationId: string, connectionId: string): Promise<PageGroup> {
    const read = this.reads.get(operationId)
    if (!read || read.connectionId !== connectionId) {
      throw new IpcRequestError(QUERY_ERROR_CODES.cancelled, 'The read is no longer open')
    }
    if (read.busy) throw invalidRequest('A group of this read is already on its way')
    return this.pull(operationId, read)
  }

  async close(operationId: string): Promise<void> {
    const read = this.reads.get(operationId)
    if (!read) return
    clearTimeout(read.timer)
    this.reads.delete(operationId)
    await read.reader.close()
  }

  private async pull(operationId: string, read: OpenRead): Promise<PageGroup> {
    clearTimeout(read.timer)
    read.busy = true
    let open = false
    try {
      const group = await read.reader.next()
      open = group.more === 'next' && this.reads.get(operationId) === read
      return group
    } finally {
      read.busy = false
      if (open) {
        read.timer = setTimeout(() => {
          void this.close(operationId).then(() => this.onIdle(operationId))
        }, this.idleMs)
        read.timer.unref()
      } else {
        await this.close(operationId)
      }
    }
  }
}
