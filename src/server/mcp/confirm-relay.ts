/**
 * MCP write confirmations across server replicas (features/server-replicas.md, "MCP write
 * confirmations"). Browsers stick to one replica, MCP clients do not: the replica serving a
 * tool call (the *origin*) may not hold the user's tabs. Through the shared state database:
 *
 * - **Presence** (`tab_presence`): every replica records, per user with open tabs, when
 *   one of its tabs was last active. Written when tabs open or close and every few seconds
 *   while activity changes; refreshed while tabs stay open; expires when a replica stops
 *   refreshing it (crash).
 * - **Relay** (`mcp_confirmations`): one record per request shown on another replica (the
 *   *target*). States: `shown` (origin → target), `answered` (target → origin, with the
 *   decision), `returned` (target → origin: no tab left to show it), `closed` (origin →
 *   target: settled, the request text removed). Records expire 10 minutes after their last
 *   change. The origin keeps the queue and the 60-second deadline; a target that dies leaves
 *   the request to time out there.
 */
import type { McpConfirmDecision, McpConfirmRequest } from '@shared/types/mcp'
import { STATE_COLLECTIONS, type FollowedRecord, type MongoState } from '../state/mongo-state'
import type { SocketHub } from '../ws/socket-hub'

/** How often presence is checked for changes. */
const PRESENCE_CHECK_MS = 2000
/** An unchanged presence is written again this often, so it does not expire. */
const PRESENCE_REFRESH_MS = 10_000
/** A presence not refreshed for this long is ignored and removed. */
const PRESENCE_TTL_MS = 30_000
/** Relay records are removed this long after their last change. */
const RECORD_TTL_MS = 10 * 60_000

export type RelayState = 'shown' | 'answered' | 'returned' | 'closed'

export interface RelayAnswer {
  decision: McpConfirmDecision
  trust: boolean
}

interface ConfirmRecord extends FollowedRecord {
  sub: string
  origin: string
  target: string
  state: RelayState
  /** The request as shown; removed once closed. */
  request?: McpConfirmRequest
  answer?: RelayAnswer
  expiresAt: Date
}

interface PresenceRecord {
  _id: string
  replica: string
  sub: string
  /** When a tab of `sub` on `replica` was last active (that replica's clock, ms). */
  lastActiveAt: number
  expiresAt: Date
}

/** A replica holding tabs of a user. */
export interface RemoteTabs {
  replica: string
  lastActiveAt: number
}

/** What the broker does with relay events. */
export interface RelayHandlers {
  /** Target side: show `request` on a local tab of `sub` (or give it back). */
  show(id: string, sub: string, request: McpConfirmRequest): void
  /** Target side: the request was settled by its origin. */
  closed(id: string, sub: string): void
  /** Origin side: the user answered on `target`. */
  answered(id: string, sub: string, target: string, answer: RelayAnswer): void
  /** Origin side: `target` had no tab left to show the request. */
  returned(id: string, sub: string, target: string): void
}

export interface McpConfirmRelayOptions {
  presenceCheckMs?: number
  presenceRefreshMs?: number
  presenceTtlMs?: number
  log?: (message: string) => void
}

/** Values in pipeline updates are wrapped so that strings starting with `$` stay text. */
function literal(value: unknown): { $literal: unknown } {
  return { $literal: value }
}

function versioned(fields: Record<string, unknown>, ttlMs: number): Record<string, unknown> {
  return {
    ...fields,
    v: { $add: [{ $ifNull: ['$v', 0] }, 1] },
    updatedAt: '$$NOW',
    expiresAt: { $add: ['$$NOW', ttlMs] }
  }
}

export class McpConfirmRelay {
  readonly replicaId: string
  private readonly checkMs: number
  private readonly refreshMs: number
  private readonly ttlMs: number
  private readonly log: (message: string) => void
  /** What this replica last wrote per user: lastActiveAt and when. */
  private readonly written = new Map<string, { lastActiveAt: number; at: number }>()
  private syncing: Promise<void> = Promise.resolve()
  private syncQueued = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private unsubscribeHub: (() => void) | undefined
  private stopFollowing: (() => Promise<void>) | undefined
  private stopped = false

  constructor(
    private readonly mongo: MongoState,
    private readonly hub: SocketHub,
    options: McpConfirmRelayOptions = {}
  ) {
    this.replicaId = mongo.replicaId
    this.checkMs = options.presenceCheckMs ?? PRESENCE_CHECK_MS
    this.refreshMs = options.presenceRefreshMs ?? PRESENCE_REFRESH_MS
    this.ttlMs = options.presenceTtlMs ?? PRESENCE_TTL_MS
    this.log = options.log ?? ((message) => console.log(message))
  }

  private get records() {
    return this.mongo.collection<ConfirmRecord>(STATE_COLLECTIONS.mcpConfirmations)
  }

  private get presence() {
    return this.mongo.collection<PresenceRecord>(STATE_COLLECTIONS.tabPresence)
  }

  /** Starts publishing presence and following the relay records. */
  start(handlers: RelayHandlers): void {
    const me = this.replicaId
    this.stopFollowing = this.mongo.follow<ConfirmRecord>(
      STATE_COLLECTIONS.mcpConfirmations,
      { $or: [{ origin: me }, { target: me }] },
      (record) => this.dispatch(record, handlers)
    )
    this.unsubscribeHub = this.hub.onChange(() => this.requestSync())
    this.requestSync()
    this.scheduleCheck()
  }

  private dispatch(record: ConfirmRecord, handlers: RelayHandlers): void {
    const me = this.replicaId
    if (record.target === me) {
      if (record.state === 'shown' && record.request) {
        handlers.show(record._id, record.sub, record.request)
      } else if (record.state === 'closed') {
        handlers.closed(record._id, record.sub)
      }
    }
    if (record.origin === me) {
      if (record.state === 'answered' && record.answer) {
        handlers.answered(record._id, record.sub, record.target, record.answer)
      } else if (record.state === 'returned') {
        handlers.returned(record._id, record.sub, record.target)
      }
    }
  }

  /**
   * The other replica whose tab of `sub` was active last. `exclude` maps replicas that gave
   * a request back to the activity they had then: they are skipped unless a tab of the user
   * was active there since (e.g. the user opened a new tab on that replica).
   */
  async mostRecentRemote(
    sub: string,
    exclude: ReadonlyMap<string, number> = new Map()
  ): Promise<RemoteTabs | undefined> {
    const found = await this.presence
      .find({
        sub,
        replica: { $ne: this.replicaId },
        $expr: { $gt: ['$expiresAt', '$$NOW'] }
      })
      .sort({ lastActiveAt: -1 })
      .limit(16)
      .toArray()
    const record = found.find((candidate) => {
      const returnedAt = exclude.get(candidate.replica)
      return returnedAt === undefined || candidate.lastActiveAt > returnedAt
    })
    return record ? { replica: record.replica, lastActiveAt: record.lastActiveAt } : undefined
  }

  /** Origin: asks `target` to show `request` (again, if it was given back by another). */
  async post(id: string, sub: string, target: string, request: McpConfirmRequest): Promise<void> {
    await this.records.updateOne(
      { _id: id },
      [
        {
          $set: versioned(
            {
              sub: literal(sub),
              origin: literal(this.replicaId),
              target: literal(target),
              state: literal('shown'),
              request: literal(request)
            },
            RECORD_TTL_MS
          )
        },
        { $unset: 'answer' }
      ],
      { upsert: true }
    )
  }

  /** Target: records the user's answer. False when the request is no longer shown here. */
  async answer(id: string, sub: string, answer: RelayAnswer): Promise<boolean> {
    const result = await this.records.updateOne(
      { _id: id, sub, target: this.replicaId, state: 'shown' },
      [
        {
          $set: versioned(
            {
              state: literal('answered'),
              answer: literal({ decision: answer.decision, trust: answer.trust })
            },
            RECORD_TTL_MS
          )
        }
      ]
    )
    return result.modifiedCount === 1
  }

  /** Target: no tab of the user is left here to show the request. */
  async giveBack(id: string): Promise<void> {
    await this.records.updateOne({ _id: id, target: this.replicaId, state: 'shown' }, [
      { $set: versioned({ state: literal('returned') }, RECORD_TTL_MS) }
    ])
  }

  /** Origin: the request is settled; its text is removed from the database. */
  async close(id: string): Promise<void> {
    await this.records.updateOne({ _id: id, origin: this.replicaId }, [
      { $set: versioned({ state: literal('closed') }, RECORD_TTL_MS) },
      { $unset: ['request', 'answer'] }
    ])
  }

  /** Writes this replica's presence now (also used by tests to skip the wait). */
  syncPresence(): Promise<void> {
    this.syncQueued = false
    const run = this.syncing.then(() => this.writePresence())
    this.syncing = run.catch((error: unknown) => {
      if (!this.stopped)
        this.log(`[mcp] cannot publish the tab presence: ${(error as Error).message}`)
    })
    return run
  }

  private requestSync(): void {
    if (this.stopped || this.syncQueued) return
    this.syncQueued = true
    queueMicrotask(() => {
      if (this.syncQueued && !this.stopped) void this.syncPresence().catch(() => undefined)
    })
  }

  private scheduleCheck(): void {
    if (this.stopped) return
    this.timer = setTimeout(() => {
      void this.syncPresence()
        .catch(() => undefined)
        .finally(() => this.scheduleCheck())
    }, this.checkMs)
    this.timer.unref()
  }

  private async writePresence(): Promise<void> {
    if (this.stopped) return
    const current = new Map<string, number>()
    for (const socket of this.hub.all()) {
      const at = socket.lastActiveAt ?? 0
      current.set(socket.user.sub, Math.max(current.get(socket.user.sub) ?? 0, at))
    }
    const now = Date.now()
    const writes: Promise<unknown>[] = []
    for (const [sub, lastActiveAt] of current) {
      const previous = this.written.get(sub)
      if (previous?.lastActiveAt === lastActiveAt && now - previous.at < this.refreshMs) continue
      this.written.set(sub, { lastActiveAt, at: now })
      writes.push(
        this.presence.updateOne(
          { _id: this.presenceId(sub) },
          [
            {
              $set: {
                replica: literal(this.replicaId),
                sub: literal(sub),
                lastActiveAt: literal(lastActiveAt),
                expiresAt: { $add: ['$$NOW', this.ttlMs] }
              }
            }
          ],
          { upsert: true }
        )
      )
    }
    for (const sub of [...this.written.keys()]) {
      if (current.has(sub)) continue
      this.written.delete(sub)
      writes.push(this.presence.deleteOne({ _id: this.presenceId(sub) }))
    }
    const results = await Promise.allSettled(writes)
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) {
      // Write everything again at the next round.
      this.written.clear()
      throw (failed).reason
    }
  }

  private presenceId(sub: string): string {
    return `${this.replicaId}:${sub}`
  }

  /** Stops following and removes this replica's presence. */
  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.unsubscribeHub?.()
    await this.syncing
    await this.stopFollowing?.()
    await this.presence.deleteMany({ replica: this.replicaId }).catch(() => undefined)
  }
}
