/**
 * Ports of the MCP core (features/mcp-server.md). The core is Electron-free and shared by the
 * desktop app and server mode: each runtime plugs in who is calling (`McpPrincipal`), how to
 * reach MongoDB (`McpClientSource`), where writes are confirmed (`McpConfirmPort`) and where
 * calls are recorded (`McpAuditSink`).
 */
import type { MongoClient, ReadPreferenceMode } from 'mongodb'
import type { ConnectionConfig, Environment } from '@shared/types/connection'
import type {
  McpActivityEntry,
  McpConfirmRequest,
  McpDatabaseScope,
  McpTokenKind
} from '@shared/types/mcp'

/** Who is calling, for the audit log, confirmations and "Trust for 10 minutes". */
export interface McpCaller {
  /** Server mode: the signed-in user's `sub`. Desktop: null. */
  sub: string | null
  /** MCP client name (and version) as reported, e.g. "Claude Code 2.1.0" (self-reported). */
  client: string
  tokenKind: McpTokenKind
  /**
   * Identifies who may reuse a "Trust for 10 minutes": the user and credential in server
   * mode, one client session on the desktop (never the self-reported name alone). The core
   * adds the tool, connection, database and collection.
   */
  trustKey: string
  /** The token or grant used (server mode, audit); null on the desktop. */
  credentialId?: string | null
  /** The OAuth client id (server mode, audit); null otherwise. */
  clientId?: string | null
  /** Concurrent calls are capped per this key (default: `trustKey`). */
  limitKey?: string
}

/** A caller's effective access to one connection, after every restriction. */
export interface McpAccess {
  connectionId: string
  name: string
  environment: Environment
  color: string | null
  level: 'read' | 'readwrite'
  databases: McpDatabaseScope
  /** Ask the user before writes (always true on production). */
  confirmWrites: boolean
  /** `query_history` may read the user's queries on this connection (opt-in). */
  queryHistory: boolean
}

/**
 * Who is calling and what they may reach. Both methods are evaluated on every tool call, so
 * revocations (access, token, connection settings) apply immediately.
 */
export interface McpPrincipal {
  readonly caller: McpCaller
  /** Exposed connection ids, in display order. */
  connectionIds(): string[]
  /** null when the connection is hidden, unknown or not allowed to this caller. */
  effectiveAccess(connectionId: string): McpAccess | null
}

/** How the core reaches MongoDB. */
export interface McpClientSource {
  /** The (shared) client of a connection, opened if needed. */
  client(connectionId: string): Promise<MongoClient>
  /** The saved configuration: read preference, and the values to hide from messages. */
  config(connectionId: string): ConnectionConfig
}

/** What a write confirmation asks, before the port adds its id and deadline. */
export type McpConfirmQuestion = Omit<McpConfirmRequest, 'id' | 'expiresAt'>

export type McpConfirmResult =
  { outcome: 'allowed'; trust: boolean } | { outcome: 'denied' | 'timeout' | 'noSession' }

/** Asks the user to allow a write (desktop: a modal; server: the user's browser tab). */
export interface McpConfirmPort {
  confirm(question: McpConfirmQuestion, caller: McpCaller): Promise<McpConfirmResult>
}

/** Receives one entry per tool call. Must not throw. */
export interface McpAuditSink {
  record(entry: McpActivityEntry): void
}

export interface McpLimits {
  /** Most documents a find / aggregate may return (`limit` is capped to it). */
  maxDocuments: number
  /** Default `limit` of find and aggregate. */
  defaultLimit: number
  /** Largest tool result, in bytes; longer results are cut and say so. */
  maxResponseBytes: number
  /** `maxTimeMS` of every read and count. */
  maxTimeMS: number
  /** Largest `$sample` of collection_schema. */
  maxSampleSize: number
  /** Most documents of one insert_documents call. */
  maxInsertDocuments: number
}

export const DEFAULT_MCP_LIMITS: McpLimits = {
  maxDocuments: 500,
  defaultLimit: 20,
  maxResponseBytes: 256 * 1024,
  maxTimeMS: 30_000,
  maxSampleSize: 1000,
  maxInsertDocuments: 1000
}

/** What a "Trust for 10 minutes" covers: one tool on one collection of one connection. */
export interface McpTrustScope {
  tool: string
  connectionId: string
  database: string
  collection: string
}

/** "Trust for 10 minutes": allowed (caller, tool, connection, namespace) until a deadline. */
export class McpTrustStore {
  private readonly until = new Map<string, number>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  private key(caller: McpCaller, scope: McpTrustScope): string {
    return JSON.stringify([
      caller.trustKey,
      scope.tool,
      scope.connectionId,
      scope.database,
      scope.collection
    ])
  }

  isTrusted(caller: McpCaller, scope: McpTrustScope): boolean {
    const key = this.key(caller, scope)
    const deadline = this.until.get(key)
    if (deadline === undefined) return false
    if (deadline > this.now()) return true
    this.until.delete(key)
    return false
  }

  trust(caller: McpCaller, scope: McpTrustScope, ms: number): void {
    this.until.set(this.key(caller, scope), this.now() + ms)
  }

  /** Forgets every trust of a user (e.g. their access changed). */
  forget(predicate: (trustKey: string) => boolean): void {
    for (const key of [...this.until.keys()]) {
      const [trustKey] = JSON.parse(key) as [string]
      if (predicate(trustKey)) this.until.delete(key)
    }
  }
}

/** One recent query, as `query_history` returns it (query texts only, no secrets). */
export interface McpHistoryItem {
  at: string
  type: string
  /** find / count / explain: filter, projection, sort, skip and limit as typed. */
  query: { filter: string; projection: string; sort: string; skip: number; limit: number } | null
  /** aggregate: the pipeline as typed. */
  text: string | null
  durationMs: number | null
  resultCount: number | null
  outcome: string
}

/** The user's query history (desktop app); server mode has none yet. */
export interface McpHistoryPort {
  recent(
    connectionId: string,
    database: string,
    collection: string,
    limit: number
  ): McpHistoryItem[]
}

/** Everything a tool call needs. */
export interface McpRuntime {
  principal: McpPrincipal
  clients: McpClientSource
  confirm: McpConfirmPort
  audit: McpAuditSink
  trust: McpTrustStore
  limits: McpLimits
  /** Enables `query_history`. */
  history?: McpHistoryPort
  /** Caps concurrent tool calls (per caller and in total); none = unlimited (tests). */
  calls?: McpCallLimiter
  now?: () => number
}

/** Per-key and global caps of concurrent tool calls (features/mcp-server.md, "Limits"). */
export class McpCallLimiter {
  private readonly running = new Map<string, number>()
  private total = 0

  constructor(
    readonly perKey = 4,
    readonly global = 32
  ) {}

  /** A release function, or null when a cap is reached. */
  tryAcquire(key: string): (() => void) | null {
    const mine = this.running.get(key) ?? 0
    if (mine >= this.perKey || this.total >= this.global) return null
    this.running.set(key, mine + 1)
    this.total += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.total -= 1
      const left = (this.running.get(key) ?? 1) - 1
      if (left <= 0) this.running.delete(key)
      else this.running.set(key, left)
    }
  }
}

export type { ReadPreferenceMode }
