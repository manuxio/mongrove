import type { Db, Document, Filter, Sort } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import {
  MAX_SLOW_QUERIES,
  MAX_SLOWMS,
  SERVER_STATUS_ERROR_CODES,
  type ProfilerStatus,
  type ProfilingLevel,
  type SetProfilingLevelRequest,
  type SlowQueriesRequest,
  type SlowQueriesResponse,
  type SlowQueryEntry
} from '@shared/types/server-status'
import type { DatabaseRef } from '@shared/ipc-contract'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { toServerStatusError } from './errors'

/** Keeps the BSON types of profile documents. */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

export interface ProfilerServiceOptions {
  /** Whether the connection asks for typed confirmation (defaults to its saved config). */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

function asDoc(value: unknown): Document | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
}

function text(value: unknown): string | undefined {
  // Strings stay strings with promoteValues: false.
  return typeof value === 'string' && value !== '' ? value : undefined
}

function toLevel(value: unknown): ProfilingLevel {
  const n = bsonToNumber(value)
  return n === 1 || n === 2 ? n : 0
}

export function isProfilingLevel(value: unknown): value is ProfilingLevel {
  return value === 0 || value === 1 || value === 2
}

/** Maps one `system.profile` document. */
export function toSlowQueryEntry(doc: Document): SlowQueryEntry {
  const ts = doc.ts instanceof Date ? doc.ts.toISOString() : ''
  const entry: SlowQueryEntry = {
    ts,
    op: String(text(doc.op) ?? ''),
    ns: String(text(doc.ns) ?? ''),
    millis: bsonToNumber(doc.millis) ?? 0,
    raw: toIpc(doc)
  }
  const plan = text(doc.planSummary)
  if (plan !== undefined) entry.planSummary = plan
  for (const field of ['docsExamined', 'keysExamined', 'nreturned'] as const) {
    const value = bsonToNumber(doc[field])
    if (value !== undefined) entry[field] = value
  }
  const client = text(doc.client)
  if (client !== undefined) entry.client = client
  const user = text(doc.user)
  if (user !== undefined) entry.user = user
  const appName = text(doc.appName)
  if (appName !== undefined) entry.appName = appName
  const command = asDoc(doc.command) ?? asDoc(doc.originatingCommand)
  if (command) entry.command = toIpc(command)
  return entry
}

/**
 * Database profiler (features/profiler.md, PROJECT.md §19): level and threshold, and the
 * slow operations recorded in `system.profile`.
 */
export class ProfilerService {
  constructor(
    private readonly provider: ClientProvider,
    private readonly options: ProfilerServiceOptions = {}
  ) {}

  async status(ref: DatabaseRef): Promise<ProfilerStatus> {
    const db = this.db(ref)
    try {
      const [profile, hello] = await Promise.all([
        db.command({ profile: -1 }),
        db.command({ hello: 1 })
      ])
      return {
        level: toLevel(profile.was),
        slowms: bsonToNumber(profile.slowms) ?? 100,
        sampleRate: bsonToNumber(profile.sampleRate) ?? 1,
        hasFilter: profile.filter !== undefined && profile.filter !== null,
        mongos: hello.msg === 'isdbgrid'
      }
    } catch (error) {
      throw toServerStatusError(error)
    }
  }

  /** `profile: level, slowms` after the typed confirmation (the database name). */
  async setLevel(request: SetProfilingLevelRequest): Promise<ProfilerStatus> {
    if (!isProfilingLevel(request.level)) throw invalidRequest('level must be 0, 1 or 2')
    if (!Number.isInteger(request.slowms) || request.slowms < 0 || request.slowms > MAX_SLOWMS) {
      throw invalidRequest(`slowms must be an integer 0 to ${MAX_SLOWMS}`)
    }
    if (await this.typedConfirmationRequired(request.connectionId)) {
      if (request.confirmName !== request.database) {
        throw new IpcRequestError(
          SERVER_STATUS_ERROR_CODES.confirmationRequired,
          'The database name must be typed to confirm'
        )
      }
    }
    try {
      await this.db(request).command({ profile: request.level, slowms: request.slowms })
    } catch (error) {
      throw toServerStatusError(error)
    }
    return this.status(request)
  }

  /** Entries of `system.profile`, slowest or newest first; empty when it does not exist. */
  async slowQueries(request: SlowQueriesRequest): Promise<SlowQueriesResponse> {
    const filter: Filter<Document> = {}
    if (request.collection !== undefined) filter.ns = `${request.database}.${request.collection}`
    if (request.minMillis !== undefined) filter.millis = { $gte: request.minMillis }
    if (request.op !== undefined) filter.op = request.op
    const sort: Sort = request.sort === 'millis' ? { millis: -1, ts: -1 } : { ts: -1 }
    const limit = Math.min(MAX_SLOW_QUERIES, Math.max(1, Math.floor(request.limit)))
    try {
      const docs = await this.db(request)
        .collection('system.profile')
        .find(filter, PRESERVE_TYPES)
        .sort(sort)
        .limit(limit)
        .toArray()
      return { entries: docs.map(toSlowQueryEntry) }
    } catch (error) {
      throw toServerStatusError(error)
    }
  }

  private async typedConfirmationRequired(connectionId: string): Promise<boolean> {
    if (this.options.typedConfirmationRequired) {
      return this.options.typedConfirmationRequired(connectionId)
    }
    return this.provider.getConfig(connectionId).appearance.typedConfirmation
  }

  private db(ref: DatabaseRef): Db {
    return this.provider.getClient(ref.connectionId).db(ref.database)
  }
}
