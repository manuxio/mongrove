/**
 * The shared state database of a multi-replica deployment (features/server-replicas.md):
 * one MongoClient, the collections, their indexes, cross-replica locks and the feed of
 * document changes made by other replicas.
 *
 * Change detection: with a replica set (or a sharded cluster) the feed uses a change stream;
 * on a standalone server it polls the `updatedAt` index (stamped with the database server's
 * clock, so replica clocks do not matter) every `pollMs`.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import {
  MongoClient,
  MongoServerError,
  type ChangeStream,
  type Collection,
  type Db,
  type Document,
  type Filter,
  type Timestamp
} from 'mongodb'
import { DEFAULT_STATE_DATABASE, DEFAULT_STATE_POLL_MS } from '../config'

/** How long a lock is held at most if its holder dies. */
const LOCK_LEASE_MS = 30_000
const LOCK_WAIT_MS = 60_000
/** Polling looks back this far, so writes that commit late are not missed. */
const POLL_OVERLAP_MS = 5000
const PING_TIMEOUT_MS = 2000

export const STATE_COLLECTIONS = {
  documents: 'documents',
  sessions: 'sessions',
  rateLimits: 'rate_limits',
  locks: 'locks',
  uploads: 'uploads',
  meta: 'meta',
  /** MCP write confirmations passed between replicas (features/server-replicas.md). */
  mcpConfirmations: 'mcp_confirmations',
  /** Which replica has browser tabs of which user (for MCP write confirmations). */
  tabPresence: 'tab_presence'
} as const

/** A record that `MongoState.follow` can track: a version bumped on every write. */
export interface FollowedRecord {
  _id: string
  /** Incremented on every write. */
  v: number
  /** Database server time of the last write. */
  updatedAt: Date
}

export interface StateDocumentRecord {
  _id: string
  /** The JSON text of the value; null once removed. */
  json: string | null
  rev: string
  /** Database server time of the last write. */
  updatedAt: Date
  /** Replica that wrote last (diagnostics). */
  writer: string
}

interface LockRecord {
  _id: string
  owner: string
  expiresAt: Date
}

export interface MongoStateOptions {
  uri: string
  database?: string
  pollMs?: number
  /** Where diagnostics go (default `console.log`). Never receives the URI. */
  log?: (message: string) => void
}

export type FeedMode = 'changeStream' | 'polling'

/** True for "duplicate key" errors (E11000). */
export function isDuplicateKey(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 11000
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class MongoState {
  /** Random id of this process (diagnostics and lock owners). */
  readonly replicaId = randomUUID()
  readonly client: MongoClient
  readonly db: Db
  readonly pollMs: number
  private readonly log: (message: string) => void
  private readonly held = new AsyncLocalStorage<ReadonlySet<string>>()
  private readonly localQueues = new Map<string, Promise<unknown>>()
  private readonly listeners = new Set<(id: string) => void>()
  private stream: ChangeStream | undefined
  private pollTimer: ReturnType<typeof setTimeout> | undefined
  private pollSince = new Date(0)
  private readonly seen = new Map<string, { rev: string; at: number }>()
  private closed = false
  private mode: FeedMode = 'polling'
  private readonly followers = new Set<() => Promise<void>>()
  /** Cluster time when the feed started: followers' change streams start there. */
  private feedStart: Timestamp | undefined

  private constructor(options: MongoStateOptions) {
    this.client = new MongoClient(options.uri, {
      appName: 'mongrove-state',
      serverSelectionTimeoutMS: 10_000
    })
    this.db = this.client.db(options.database ?? DEFAULT_STATE_DATABASE)
    this.pollMs = options.pollMs ?? DEFAULT_STATE_POLL_MS
    this.log = options.log ?? ((message) => console.log(message))
  }

  /** Connects, creates the indexes and starts the change feed. */
  static async connect(options: MongoStateOptions): Promise<MongoState> {
    const state = new MongoState(options)
    try {
      await state.client.connect()
      await state.ensureIndexes()
      await state.startFeed()
    } catch (error) {
      await state.client.close().catch(() => undefined)
      throw error
    }
    return state
  }

  get feedMode(): FeedMode {
    return this.mode
  }

  collection<T extends Document>(name: string): Collection<T> {
    return this.db.collection<T>(name)
  }

  get documents(): Collection<StateDocumentRecord> {
    return this.collection<StateDocumentRecord>(STATE_COLLECTIONS.documents)
  }

  private async ensureIndexes(): Promise<void> {
    const c = STATE_COLLECTIONS
    await Promise.all([
      this.collection(c.documents).createIndex({ updatedAt: 1 }),
      this.collection(c.sessions).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.collection(c.sessions).createIndex({ sub: 1 }),
      this.collection(c.rateLimits).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.collection(c.locks).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 3600 }),
      this.collection(c.mcpConfirmations).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.collection(c.mcpConfirmations).createIndex({ updatedAt: 1 }),
      this.collection(c.tabPresence).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.collection(c.tabPresence).createIndex({ sub: 1, lastActiveAt: -1 })
    ])
  }

  /** True when the database answers within 2 seconds (`/readyz`). */
  async ping(): Promise<boolean> {
    if (this.closed) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), PING_TIMEOUT_MS)
      })
      const ping = this.db
        .command({ ping: 1 })
        .then(() => true)
        .catch(() => false)
      return await Promise.race([ping, timeout])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /**
   * Runs `fn` holding the cross-replica lock `name` (a lease in the `locks` collection).
   * Reentrant within the same async call chain; calls of the same process queue locally.
   */
  async exclusive<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const held = this.held.getStore()
    if (held?.has(name)) return fn()
    const previous = this.localQueues.get(name) ?? Promise.resolve()
    const run = previous
      .catch(() => undefined)
      .then(async () => {
        const token = await this.acquire(name)
        try {
          return await this.held.run(new Set([...(held ?? []), name]), fn)
        } finally {
          await this.release(name, token)
        }
      })
    this.localQueues.set(name, run)
    void run.then(
      () => this.clearQueue(name, run),
      () => this.clearQueue(name, run)
    )
    return run
  }

  private clearQueue(name: string, settled: Promise<unknown>): void {
    if (this.localQueues.get(name) === settled) this.localQueues.delete(name)
  }

  private async acquire(name: string): Promise<string> {
    const locks = this.collection<LockRecord>(STATE_COLLECTIONS.locks)
    const token = `${this.replicaId}:${randomUUID()}`
    const started = Date.now()
    for (let attempt = 0; ; attempt++) {
      const now = new Date()
      try {
        await locks.updateOne(
          { _id: name, expiresAt: { $lte: now } },
          { $set: { owner: token, expiresAt: new Date(now.getTime() + LOCK_LEASE_MS) } },
          { upsert: true }
        )
        return token
      } catch (error) {
        if (!isDuplicateKey(error)) throw error
      }
      if (Date.now() - started > LOCK_WAIT_MS) {
        throw new Error(`Timed out waiting for the state lock "${name}"`)
      }
      await delay(Math.min(20 * 2 ** Math.min(attempt, 4), 250) + Math.random() * 20)
    }
  }

  private async release(name: string, token: string): Promise<void> {
    await this.collection<LockRecord>(STATE_COLLECTIONS.locks)
      .deleteOne({ _id: name, owner: token })
      .catch((error: unknown) => {
        this.log(`[state] cannot release the lock "${name}": ${(error as Error).message}`)
      })
  }

  /** Listens to changes of `documents` (ids); the listener filters its own writes. */
  onDocumentChange(listener: (id: string) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(id: string): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(id)
      } catch (error) {
        console.error('[state] change listener failed', error)
      }
    }
  }

  private async startFeed(): Promise<void> {
    const hello = await this.db.admin().command({ hello: 1 })
    const replicated = typeof hello['setName'] === 'string' || hello['msg'] === 'isdbgrid'
    const operationTime: unknown = hello['operationTime']
    if (operationTime !== null && typeof operationTime === 'object') {
      this.feedStart = operationTime as Timestamp
    }
    if (replicated) {
      try {
        this.startStream()
        this.mode = 'changeStream'
        return
      } catch (error) {
        this.log(`[state] change streams unavailable (${(error as Error).message}): polling`)
      }
    }
    const localTime: unknown = hello['localTime']
    this.pollSince = localTime instanceof Date ? localTime : new Date()
    this.mode = 'polling'
    this.schedulePoll()
  }

  private startStream(): void {
    const stream = this.documents.watch(
      [{ $match: { operationType: { $in: ['insert', 'update', 'replace', 'delete'] } } }],
      { fullDocument: 'default' }
    )
    stream.on('change', (change) => {
      if ('documentKey' in change) this.emit(String(change.documentKey._id))
    })
    stream.on('error', (error: Error) => {
      if (this.closed) return
      this.log(`[state] change stream failed (${error.message}): switching to polling`)
      void stream.close().catch(() => undefined)
      this.stream = undefined
      this.mode = 'polling'
      this.pollSince = new Date(Date.now() - POLL_OVERLAP_MS)
      this.schedulePoll()
    })
    this.stream = stream
  }

  private schedulePoll(): void {
    if (this.closed) return
    this.pollTimer = setTimeout(() => {
      this.poll()
        .catch((error: unknown) => {
          this.log(`[state] polling failed: ${(error as Error).message}`)
        })
        .finally(() => this.schedulePoll())
    }, this.pollMs)
    this.pollTimer.unref()
  }

  /** One polling round (also called by tests to skip the wait). */
  async poll(): Promise<void> {
    const since = new Date(this.pollSince.getTime() - POLL_OVERLAP_MS)
    const changed = await this.documents
      .find({ updatedAt: { $gte: since } }, { projection: { _id: 1, rev: 1, updatedAt: 1 } })
      .toArray()
    let latest = this.pollSince
    for (const record of changed) {
      if (record.updatedAt > latest) latest = record.updatedAt
      const known = this.seen.get(record._id)
      if (known?.rev === record.rev) continue
      this.seen.set(record._id, { rev: record.rev, at: record.updatedAt.getTime() })
      this.emit(record._id)
    }
    this.pollSince = latest
    const horizon = since.getTime() - POLL_OVERLAP_MS
    for (const [id, entry] of this.seen) if (entry.at < horizon) this.seen.delete(id)
  }

  /**
   * Follows the inserts and updates of the collection `name` (records written with a
   * version `v` and `updatedAt` stamped with `$$NOW`): `listener` receives each new version
   * once, as a full document. With a change stream the listener sees the latest version at
   * the time of the lookup (intermediate versions may be skipped); when polling, records
   * matching `pollFilter` written since the last round are read every `pollMs`.
   * Returns a function that stops following.
   */
  follow<T extends FollowedRecord>(
    name: string,
    pollFilter: Filter<T>,
    listener: (record: T) => void
  ): () => Promise<void> {
    const collection = this.collection<T>(name)
    const seen = new Map<string, { v: number; at: number }>()
    let stream: ChangeStream<T> | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let since = new Date(Date.now() - POLL_OVERLAP_MS)
    let stopped = false

    const deliver = (record: T): void => {
      const known = seen.get(record._id)
      if (known !== undefined && known.v >= record.v) return
      seen.set(record._id, { v: record.v, at: record.updatedAt.getTime() })
      try {
        listener(record)
      } catch (error) {
        console.error(`[state] follower of ${name} failed`, error)
      }
    }
    const round = async (): Promise<void> => {
      const from = new Date(since.getTime() - POLL_OVERLAP_MS)
      const records = await collection
        .find({ $and: [pollFilter, { updatedAt: { $gte: from } }] } as Filter<T>)
        .toArray()
      for (const record of records as T[]) {
        if (record.updatedAt > since) since = record.updatedAt
        deliver(record)
      }
      const horizon = from.getTime() - POLL_OVERLAP_MS
      for (const [id, entry] of seen) if (entry.at < horizon) seen.delete(id)
    }
    const schedule = (): void => {
      if (stopped || this.closed) return
      timer = setTimeout(() => {
        round()
          .catch((error: unknown) => {
            if (!stopped) this.log(`[state] polling ${name} failed: ${(error as Error).message}`)
          })
          .finally(schedule)
      }, this.pollMs)
      timer.unref()
    }
    const poll = (): void => {
      since = new Date(Date.now() - POLL_OVERLAP_MS)
      schedule()
    }

    if (this.mode === 'changeStream') {
      try {
        stream = collection.watch<T>(
          [{ $match: { operationType: { $in: ['insert', 'update', 'replace'] } } }],
          {
            fullDocument: 'updateLookup',
            // The stream opens asynchronously: starting at the connection's cluster time
            // keeps the writes made while it opens.
            ...(this.feedStart ? { startAtOperationTime: this.feedStart } : {})
          }
        )
        stream.on('change', (change) => {
          if ('fullDocument' in change && change.fullDocument) deliver(change.fullDocument)
        })
        stream.on('error', (error: Error) => {
          if (stopped || this.closed) return
          this.log(`[state] change stream on ${name} failed (${error.message}): polling`)
          void stream?.close().catch(() => undefined)
          stream = undefined
          poll()
        })
      } catch (error) {
        this.log(`[state] change stream on ${name} unavailable (${(error as Error).message})`)
        stream = undefined
        poll()
      }
    } else {
      poll()
    }

    const stop = async (): Promise<void> => {
      stopped = true
      this.followers.delete(stop)
      if (timer !== undefined) clearTimeout(timer)
      await stream?.close().catch(() => undefined)
    }
    this.followers.add(stop)
    return stop
  }

  /** Stops the feed and closes the client. */
  async close(): Promise<void> {
    this.closed = true
    await Promise.all([...this.followers].map((stop) => stop()))
    if (this.pollTimer !== undefined) clearTimeout(this.pollTimer)
    await this.stream?.close().catch(() => undefined)
    await this.client.close()
  }
}
