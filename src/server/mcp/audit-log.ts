import { appendFile, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { McpActivityEntry, McpActivityQuery, McpCallOutcome } from '@shared/types/mcp'
import type { McpAuditSink } from '../../main/services/mcp/types'

export const AUDIT_FILE = 'mcp-activity.jsonl'
export const AUDIT_ROTATED_FILE = 'mcp-activity.1.jsonl'
/** The file is rotated past this size; one rotated file is kept. */
export const AUDIT_MAX_BYTES = 5 * 1024 * 1024
/** Entries kept in memory for Administration › MCP › Activity. */
export const AUDIT_MEMORY_ENTRIES = 5000
export const DEFAULT_ACTIVITY_LIMIT = 200
export const MAX_ACTIVITY_LIMIT = 1000

const OUTCOMES: readonly McpCallOutcome[] = ['ok', 'error', 'denied', 'timeout']

function isEntry(value: unknown): value is McpActivityEntry {
  const o = value as Partial<McpActivityEntry> | null
  return (
    typeof o === 'object' &&
    o !== null &&
    typeof o.at === 'string' &&
    typeof o.tool === 'string' &&
    typeof o.client === 'string' &&
    OUTCOMES.includes(o.outcome as McpCallOutcome)
  )
}

function parseLines(text: string): McpActivityEntry[] {
  const entries: McpActivityEntry[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const value: unknown = JSON.parse(line)
      if (isEntry(value)) entries.push(value)
    } catch {
      // A torn last line (crash while writing): skipped.
    }
  }
  return entries
}

/**
 * The server's MCP activity log (features/mcp-server.md, "Audit"): one JSON line per tool
 * call in `<dataDir>/mcp-activity.jsonl`, rotated to `mcp-activity.1.jsonl` past
 * `AUDIT_MAX_BYTES`. The newest entries are also kept in memory for the admin view.
 * Arguments are already cut to 500 characters by the core; results are never stored.
 */
export class McpAuditLog implements McpAuditSink {
  private entries: McpActivityEntry[] = []
  private queue: Promise<void> = Promise.resolve()
  private size = 0
  private readonly listeners = new Set<(entry: McpActivityEntry) => void>()

  constructor(
    private readonly dataDir: string,
    private readonly maxBytes = AUDIT_MAX_BYTES
  ) {}

  private path(name: string): string {
    return join(this.dataDir, name)
  }

  async load(): Promise<void> {
    const read = async (name: string): Promise<string> => {
      try {
        return await readFile(this.path(name), 'utf8')
      } catch {
        return ''
      }
    }
    const [rotated, current] = await Promise.all([read(AUDIT_ROTATED_FILE), read(AUDIT_FILE)])
    this.entries = [...parseLines(rotated), ...parseLines(current)].slice(-AUDIT_MEMORY_ENTRIES)
    this.size = Buffer.byteLength(current)
  }

  record(entry: McpActivityEntry): void {
    this.entries.push(entry)
    if (this.entries.length > AUDIT_MEMORY_ENTRIES) {
      this.entries.splice(0, this.entries.length - AUDIT_MEMORY_ENTRIES)
    }
    const line = `${JSON.stringify(entry)}\n`
    this.queue = this.queue
      .then(() => this.append(line))
      .catch((error: unknown) => {
        console.error('[mcp] cannot write the activity log', error)
      })
    for (const listener of [...this.listeners]) {
      try {
        listener(entry)
      } catch (error) {
        console.error('[mcp] activity listener failed', error)
      }
    }
  }

  private async append(line: string): Promise<void> {
    const bytes = Buffer.byteLength(line)
    if (this.size > 0 && this.size + bytes > this.maxBytes) {
      await rename(this.path(AUDIT_FILE), this.path(AUDIT_ROTATED_FILE)).catch(() => undefined)
      this.size = 0
    }
    await appendFile(this.path(AUDIT_FILE), line, 'utf8')
    this.size += bytes
  }

  /** Newest first, filtered. */
  query(query: McpActivityQuery = {}): McpActivityEntry[] {
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_ACTIVITY_LIMIT, 1), MAX_ACTIVITY_LIMIT)
    const result: McpActivityEntry[] = []
    for (let i = this.entries.length - 1; i >= 0 && result.length < limit; i--) {
      const entry = this.entries[i]
      if (!entry) continue
      if (query.sub !== undefined && entry.sub !== query.sub) continue
      if (query.tool !== undefined && entry.tool !== query.tool) continue
      if (query.outcome !== undefined && entry.outcome !== query.outcome) continue
      result.push(entry)
    }
    return result
  }

  /** Size of the current file (tests). */
  async fileSize(): Promise<number> {
    try {
      return (await stat(this.path(AUDIT_FILE))).size
    } catch {
      return 0
    }
  }

  /** Waits for pending writes. */
  flush(): Promise<void> {
    return this.queue
  }

  onRecord(listener: (entry: McpActivityEntry) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}
