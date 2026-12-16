/**
 * Server status, current operations and profiler (features/server-status.md,
 * features/profiler.md). Metrics are plain numbers (counters converted for display);
 * commands, op ids and raw outputs are canonical EJSON payloads, never plain JS values.
 */
import type { EjsonPayload } from '../bson-serialize'

/** Deployment type shown in the header. */
export type Topology = 'standalone' | 'replicaSet' | 'sharded'

/** Operation types of the `opcounters` section (chart series, in this order). */
export const OP_TYPES = ['query', 'insert', 'update', 'delete', 'getmore', 'command'] as const
export type OpType = (typeof OP_TYPES)[number]

/** Cumulative operation counters since the server started. */
export type OpCounters = Record<OpType, number>

export interface ReplicaMember {
  /** `host:port`. */
  name: string
  /** `stateStr`: PRIMARY, SECONDARY, ARBITER, … (MongoDB names, not translated). */
  state: string
  /** 1 = up, 0 = down. */
  health: number
  /** The member this connection talks to. */
  self: boolean
  /** Replication lag behind the primary in seconds (secondaries only). */
  lagSeconds?: number
  /** Round-trip time from the answering member (absent for itself). */
  pingMs?: number
  /** Last applied operation time (ISO 8601). */
  optime?: string
}

/** Replica set members, or why they are not available. */
export type ReplicationInfo =
  | { available: true; setName: string; members: ReplicaMember[] }
  | { available: false; code: string; message: string }

/** One sample of `serverStatus` (plus `hello` and `replSetGetStatus`). */
export interface ServerStatusSnapshot {
  /** When the sample was taken (ISO 8601, the server's `localTime` when present). */
  sampledAt: string
  host: string
  version: string
  /** `mongod` or `mongos`. */
  process: string
  topology: Topology
  /** Replica set name, when the server belongs to one. */
  setName?: string
  storageEngine?: string
  uptimeSeconds: number
  connections: { current: number; available: number; active?: number }
  memory: { residentMb?: number; virtualMb?: number }
  /** Cumulative bytes since start (rates are computed from two samples). */
  network: { bytesIn: number; bytesOut: number; numRequests: number }
  opcounters: OpCounters
  /** WiredTiger cache usage, when the engine reports it. */
  cache?: { bytesInCache: number; maxBytes: number; dirtyBytes?: number }
  /** Absent for standalone servers and mongos. */
  replication?: ReplicationInfo
}

export interface CurrentOpRequest {
  connectionId: string
  /** Also list idle connections and internal (system) operations. */
  includeIdle: boolean
}

/** One entry of `$currentOp`. */
export interface CurrentOpEntry {
  /** The op id as returned (Int32, Long or `shard:id` string), canonical EJSON. */
  opid: EjsonPayload
  /** The op id as text, for display and typed confirmation. */
  opidText: string
  /** `op`: query, getmore, insert, update, remove, command, none… */
  type: string
  /** `database.collection`, '' when none. */
  ns: string
  desc?: string
  active: boolean
  /** Running time in seconds (fractional). */
  secsRunning?: number
  /** e.g. `COLLSCAN`, `IXSCAN { a: 1 }`. */
  planSummary?: string
  client?: string
  appName?: string
  user?: string
  waitingForLock?: boolean
  killPending?: boolean
  /** The operation's command (or the originating command of a getMore), canonical EJSON. */
  command?: EjsonPayload
  /** The whole `$currentOp` document, canonical EJSON. */
  raw: EjsonPayload
}

export interface CurrentOpResponse {
  ops: CurrentOpEntry[]
  /** False when the user may only see their own operations (no `inprog` privilege). */
  allUsers: boolean
}

export interface KillOpRequest {
  connectionId: string
  /** Canonical EJSON of the op id (from `CurrentOpEntry.opid`). */
  opid: EjsonPayload
  /** The op id as typed by the user; required on connections with typed confirmation. */
  confirmName?: string
}

/** 0 off, 1 slow operations only, 2 every operation. */
export type ProfilingLevel = 0 | 1 | 2

export interface ProfilerStatus {
  level: ProfilingLevel
  /** Threshold of "slow" in milliseconds (server-wide on mongod). */
  slowms: number
  sampleRate: number
  /** A profiling filter is set (MongoDB 4.4.2+): slowms may not apply. */
  hasFilter: boolean
  /** The server is a mongos: only level 0 is accepted (slowms still applies to logs). */
  mongos: boolean
}

export interface SetProfilingLevelRequest {
  connectionId: string
  database: string
  level: ProfilingLevel
  slowms: number
  /** The database name as typed by the user; required on typed-confirmation connections. */
  confirmName?: string
}

export const SLOW_QUERY_SORTS = ['millis', 'ts'] as const
export type SlowQuerySort = (typeof SLOW_QUERY_SORTS)[number]

export interface SlowQueriesRequest {
  connectionId: string
  database: string
  /** Only operations on this collection. */
  collection?: string
  /** Only operations of at least this duration (ms). */
  minMillis?: number
  /** Only this `op` (query, update, …). */
  op?: string
  sort: SlowQuerySort
  limit: number
}

/** One `system.profile` document, summarised. */
export interface SlowQueryEntry {
  /** ISO 8601. */
  ts: string
  op: string
  ns: string
  millis: number
  planSummary?: string
  docsExamined?: number
  keysExamined?: number
  nreturned?: number
  client?: string
  user?: string
  appName?: string
  command?: EjsonPayload
  /** The whole profile document, canonical EJSON. */
  raw: EjsonPayload
}

export interface SlowQueriesResponse {
  entries: SlowQueryEntry[]
}

/** Largest number of profile entries read at once. */
export const MAX_SLOW_QUERIES = 1000
/** Largest slowms accepted (one day). */
export const MAX_SLOWMS = 86_400_000

/** Error codes (keys of the `serverStatus` namespace) sent by these channels. */
export const SERVER_STATUS_ERROR_CODES = {
  /** The MongoDB user lacks the privilege (Unauthorized). */
  notAllowed: 'serverStatus:errors.notAllowed',
  /** The deployment does not support the command (mongos, Atlas shared tiers…). */
  notSupported: 'serverStatus:errors.notSupported',
  /** Typed confirmation missing or wrong. */
  confirmationRequired: 'serverStatus:errors.confirmationRequired'
} as const
