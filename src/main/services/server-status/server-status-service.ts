import type { Db, Document } from 'mongodb'
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import {
  OP_TYPES,
  SERVER_STATUS_ERROR_CODES,
  type CurrentOpEntry,
  type CurrentOpRequest,
  type CurrentOpResponse,
  type KillOpRequest,
  type OpCounters,
  type ReplicaMember,
  type ReplicationInfo,
  type ServerStatusSnapshot,
  type Topology
} from '@shared/types/server-status'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { isUnauthorized, toServerStatusError } from './errors'

/** Keeps the BSON types of raw outputs (an Int32 stays an Int32, a Long a Long). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

export interface ServerStatusServiceOptions {
  /** Whether the connection asks for typed confirmation (defaults to its saved config). */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

function asDoc(value: unknown): Document | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
}

function num(value: unknown): number | undefined {
  return bsonToNumber(value)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function isoDate(value: unknown): string | undefined {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : undefined
}

/** `mongod` / `mongos` from `serverStatus.process`, which may be a full path on Windows. */
export function processName(value: unknown): string {
  const path = typeof value === 'string' ? value : ''
  const base = path.split(/[\\/]/).pop() ?? ''
  if (/^mongos(\.exe)?$|^mongos[-_.]/i.test(base)) return 'mongos'
  if (/^mongod(\.exe)?$|^mongod[-_.]/i.test(base)) return 'mongod'
  return base
}

/**
 * Keys that canonical EJSON reads as a type wrapper (`$regex`, `$date`, …). serverStatus
 * uses some as plain names (`metrics.operatorCounters.match.$regex`), which would not
 * survive `fromIpc`.
 */
const EJSON_TYPE_KEYS = new Set([
  '$oid',
  '$date',
  '$numberInt',
  '$numberLong',
  '$numberDouble',
  '$numberDecimal',
  '$binary',
  '$uuid',
  '$code',
  '$scope',
  '$symbol',
  '$timestamp',
  '$regex',
  '$options',
  '$regularExpression',
  '$minKey',
  '$maxKey',
  '$dbPointer',
  '$ref',
  '$id',
  '$db',
  '$undefined'
])

/** Fullwidth dollar sign: looks like `$` but is not read as a type wrapper. */
const ESCAPED_DOLLAR = '\uFF04'

function isPlainObject(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/**
 * Renames, in plain sub-documents of a server output, the keys that collide with EJSON
 * type wrappers (`$regex` → `＄regex`). BSON values (Long, Int32, Date…) are kept as they are.
 */
export function escapeTypeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(escapeTypeKeys)
  if (!isPlainObject(value)) return value
  const out: Document = {}
  for (const [key, child] of Object.entries(value)) {
    const name = EJSON_TYPE_KEYS.has(key) ? ESCAPED_DOLLAR + key.slice(1) : key
    out[name] = escapeTypeKeys(child)
  }
  return out
}

function topologyOf(hello: Document, process: string): Topology {
  if (hello.msg === 'isdbgrid' || process === 'mongos') return 'sharded'
  if (typeof hello.setName === 'string') return 'replicaSet'
  return 'standalone'
}

function opCounters(value: unknown): OpCounters {
  const doc = asDoc(value) ?? {}
  const counters = {} as OpCounters
  for (const type of OP_TYPES) counters[type] = num(doc[type]) ?? 0
  return counters
}

/** Members of `replSetGetStatus` with their lag behind the primary. */
export function replicaMembers(status: Document): ReplicaMember[] {
  const members = Array.isArray(status.members) ? (status.members as unknown[]) : []
  const docs = members.map(asDoc).filter((m): m is Document => m !== undefined)
  const primary = docs.find((m) => m.stateStr === 'PRIMARY')
  const primaryTime = primary?.optimeDate instanceof Date ? primary.optimeDate.getTime() : undefined
  return docs.map((m) => {
    const member: ReplicaMember = {
      name: String(m.name ?? ''),
      state: String(m.stateStr ?? ''),
      health: num(m.health) ?? 0,
      self: m.self === true
    }
    const optime = isoDate(m.optimeDate)
    if (optime !== undefined) member.optime = optime
    if (m.stateStr === 'SECONDARY' && primaryTime !== undefined && m.optimeDate instanceof Date) {
      member.lagSeconds = Math.max(0, (primaryTime - m.optimeDate.getTime()) / 1000)
    }
    const ping = num(m.pingMs)
    if (ping !== undefined) member.pingMs = ping
    return member
  })
}

/** Builds the snapshot from `serverStatus`, `hello` and the replica set info. */
export function parseServerStatus(
  status: Document,
  hello: Document,
  replication?: ReplicationInfo
): ServerStatusSnapshot {
  const process = processName(status.process)
  const connections = asDoc(status.connections) ?? {}
  const mem = asDoc(status.mem) ?? {}
  const network = asDoc(status.network) ?? {}
  const cacheDoc = asDoc(asDoc(status.wiredTiger)?.cache)
  const snapshot: ServerStatusSnapshot = {
    sampledAt: isoDate(status.localTime) ?? new Date().toISOString(),
    host: String(status.host ?? ''),
    version: String(status.version ?? ''),
    process,
    topology: topologyOf(hello, process),
    uptimeSeconds: num(status.uptime) ?? 0,
    connections: {
      current: num(connections.current) ?? 0,
      available: num(connections.available) ?? 0
    },
    memory: {},
    network: {
      bytesIn: num(network.bytesIn) ?? 0,
      bytesOut: num(network.bytesOut) ?? 0,
      numRequests: num(network.numRequests) ?? 0
    },
    opcounters: opCounters(status.opcounters)
  }
  const active = num(connections.active)
  if (active !== undefined) snapshot.connections.active = active
  const resident = num(mem.resident)
  if (resident !== undefined) snapshot.memory.residentMb = resident
  const virtual = num(mem.virtual)
  if (virtual !== undefined) snapshot.memory.virtualMb = virtual
  const setName = text(hello.setName)
  if (setName !== undefined) snapshot.setName = setName
  const engine = text(asDoc(status.storageEngine)?.name)
  if (engine !== undefined) snapshot.storageEngine = engine
  if (cacheDoc) {
    const inCache = num(cacheDoc['bytes currently in the cache'])
    const max = num(cacheDoc['maximum bytes configured'])
    if (inCache !== undefined && max !== undefined) {
      snapshot.cache = { bytesInCache: inCache, maxBytes: max }
      const dirty = num(cacheDoc['tracked dirty bytes in the cache'])
      if (dirty !== undefined) snapshot.cache.dirtyBytes = dirty
    }
  }
  if (replication) snapshot.replication = replication
  return snapshot
}

/**
 * Driver monitoring: an awaitable `hello` / `isMaster` (with `maxAwaitTimeMS`) waits on the
 * server for topology changes and looks like a long-running command.
 */
function isAwaitableHello(op: Document): boolean {
  const command = asDoc(op.command)
  if (!command || command.maxAwaitTimeMS === undefined) return false
  return 'hello' in command || 'isMaster' in command || 'ismaster' in command
}

/** The op running `$currentOp` itself (left out of the list). */
function isOwnCurrentOp(op: Document): boolean {
  const command = asDoc(op.command)
  if (!command || num(command.aggregate) !== 1) return false
  const first = Array.isArray(command.pipeline) ? asDoc(command.pipeline[0]) : undefined
  return first !== undefined && '$currentOp' in first
}

function opidText(opid: unknown): string {
  if (typeof opid === 'string') return opid
  const n = bsonToNumber(opid)
  if (n !== undefined) {
    const long = opid as { _bsontype?: unknown; toString?: () => string }
    return long._bsontype === 'Long' && typeof long.toString === 'function'
      ? long.toString()
      : String(n)
  }
  return String(opid)
}

/** Maps one `$currentOp` document. */
export function toCurrentOpEntry(op: Document): CurrentOpEntry {
  const entry: CurrentOpEntry = {
    opid: toIpc(op.opid ?? null),
    opidText: opidText(op.opid),
    type: String(op.op ?? op.type ?? ''),
    ns: typeof op.ns === 'string' ? op.ns : '',
    active: op.active === true,
    raw: toIpc(op)
  }
  const micros = num(op.microsecs_running)
  const secs = micros !== undefined ? micros / 1e6 : num(op.secs_running)
  if (secs !== undefined) entry.secsRunning = secs
  const desc = text(op.desc)
  if (desc !== undefined) entry.desc = desc
  const plan = text(op.planSummary)
  if (plan !== undefined) entry.planSummary = plan
  const client = text(op.client) ?? text(op.client_s)
  if (client !== undefined) entry.client = client
  const appName = text(op.appName)
  if (appName !== undefined) entry.appName = appName
  const users = Array.isArray(op.effectiveUsers) ? (op.effectiveUsers as unknown[]) : []
  const user = text(asDoc(users[0])?.user)
  if (user !== undefined) entry.user = user
  if (op.waitingForLock === true) entry.waitingForLock = true
  if (op.killPending === true) entry.killPending = true
  // A getMore carries the query in the command that opened the cursor.
  const own = asDoc(op.command)
  const command =
    own && 'getMore' in own
      ? (asDoc(op.originatingCommand) ?? own)
      : (own ?? asDoc(op.originatingCommand))
  if (command) entry.command = toIpc(command)
  return entry
}

/** The op id to send to `killOp`: a number, or a `shard:id` string on mongos. */
function decodeOpid(payload: EjsonPayload): { op: number | string; text: string } {
  let value: unknown
  try {
    value = fromIpc(payload)
  } catch {
    throw invalidRequest('opid is not valid canonical Extended JSON')
  }
  if (typeof value === 'string') {
    if (value === '') throw invalidRequest('opid must not be empty')
    return { op: value, text: value }
  }
  const n = bsonToNumber(value)
  if (n === undefined || !Number.isInteger(n)) throw invalidRequest('opid must be an integer')
  return { op: n, text: opidText(value) }
}

/**
 * Server status (features/server-status.md, PROJECT.md §12): one sample of `serverStatus`
 * with replica set members, the full raw output, current operations and `killOp`.
 * Rates (operations / s, network) are computed by the caller from two samples.
 */
export class ServerStatusService {
  constructor(
    private readonly provider: ClientProvider,
    private readonly options: ServerStatusServiceOptions = {}
  ) {}

  async overview(connectionId: string): Promise<ServerStatusSnapshot> {
    const admin = this.admin(connectionId)
    let status: Document
    let hello: Document
    try {
      ;[status, hello] = await Promise.all([
        admin.command({ serverStatus: 1 }),
        admin.command({ hello: 1 })
      ])
    } catch (error) {
      throw toServerStatusError(error)
    }
    let replication: ReplicationInfo | undefined
    if (typeof hello.setName === 'string') {
      try {
        const rs = await admin.command({ replSetGetStatus: 1 })
        replication = { available: true, setName: hello.setName, members: replicaMembers(rs) }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        replication = {
          available: false,
          code: isUnauthorized(error)
            ? SERVER_STATUS_ERROR_CODES.notAllowed
            : QUERY_ERROR_CODES.server,
          message
        }
      }
    }
    return parseServerStatus(status, hello, replication)
  }

  /** The whole `serverStatus` output with its BSON types. */
  async raw(connectionId: string): Promise<EjsonPayload> {
    try {
      const status = await this.admin(connectionId).command({ serverStatus: 1 }, PRESERVE_TYPES)
      return toIpc(escapeTypeKeys(status))
    } catch (error) {
      throw toServerStatusError(error)
    }
  }

  /**
   * `$currentOp` of every user (only the caller's own without the `inprog` privilege),
   * longest running first. Without `includeIdle`, idle connections, internal threads
   * (operations without a client) and drivers' awaitable `hello` monitoring are left out.
   */
  async currentOp(request: CurrentOpRequest): Promise<CurrentOpResponse> {
    const run = async (allUsers: boolean): Promise<Document[]> =>
      this.admin(request.connectionId)
        .aggregate([
          {
            $currentOp: {
              allUsers,
              idleConnections: request.includeIdle,
              idleSessions: request.includeIdle
            }
          }
        ])
        .toArray()
    let docs: Document[]
    let allUsers = true
    try {
      docs = await run(true)
    } catch (error) {
      if (!isUnauthorized(error)) throw toServerStatusError(error)
      allUsers = false
      try {
        docs = await run(false)
      } catch (retryError) {
        throw toServerStatusError(retryError)
      }
    }
    const ops = docs
      .filter((op) => !isOwnCurrentOp(op))
      .filter(
        (op) =>
          request.includeIdle ||
          (op.active === true &&
            (text(op.client) ?? text(op.client_s)) !== undefined &&
            !isAwaitableHello(op))
      )
      .map(toCurrentOpEntry)
      .sort((a, b) => (b.secsRunning ?? 0) - (a.secsRunning ?? 0))
    return { ops, allUsers }
  }

  /** `killOp`, after the typed confirmation (the op id) when the connection asks for it. */
  async killOp(request: KillOpRequest): Promise<void> {
    const { op, text: typed } = decodeOpid(request.opid)
    if (await this.typedConfirmationRequired(request.connectionId)) {
      if (request.confirmName !== typed) {
        throw new IpcRequestError(
          SERVER_STATUS_ERROR_CODES.confirmationRequired,
          'The operation id must be typed to confirm'
        )
      }
    }
    try {
      await this.admin(request.connectionId).command({ killOp: 1, op })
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

  private admin(connectionId: string): Db {
    return this.provider.getClient(connectionId).db('admin')
  }
}
