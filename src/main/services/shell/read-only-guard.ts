/**
 * The read-only guard of the SmartShell (features/smartshell.md, rules 4 and 7).
 *
 * It wraps the mongosh service provider, the layer every shell call goes through, so code
 * built at run time cannot get around it. While the session is read-only:
 * - write methods and write commands are refused;
 * - `$out` / `$merge` pipelines are refused;
 * - new connections are guarded too, and the raw driver client is never handed out;
 * - reads that accept `maxTimeMS` get the configured time limit, unless the code set one.
 *
 * Like every Mongrove setting this is best effort against malicious code (rule 6): only the
 * privileges of the connection's MongoDB user are a guarantee.
 */

import { shieldResult, unwrapArgument } from './driver-shield'

export interface GuardState {
  readOnly: boolean
  /** Time limit for reads while read-only, in ms; 0 = none. */
  timeLimitMs: number
  /** False in server mode: `new Mongo()` / `connect()` would reach arbitrary hosts. */
  allowNewConnections: boolean
}

/** Thrown for a refused call; the worker maps it to `errors:shell.locked`. */
export class ShellLockedError extends Error {
  override readonly name = 'ShellLockedError'

  constructor(readonly operation: string) {
    super(`This connection is locked: unlock editing to write (${operation})`)
  }
}

/** Thrown when new connections are not allowed (server mode). */
export class ShellNewConnectionError extends Error {
  override readonly name = 'ShellNewConnectionError'

  constructor() {
    super('Opening other connections from the shell is not allowed here')
  }
}

const WRITE_METHODS = new Set([
  'dropDatabase',
  'bulkWrite',
  'clientBulkWrite',
  'deleteMany',
  'deleteOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'insertMany',
  'insertOne',
  'replaceOne',
  'updateMany',
  'updateOne',
  'createIndexes',
  'dropCollection',
  'renameCollection',
  'initializeBulkOp',
  'createSearchIndexes',
  'dropSearchIndex',
  'updateSearchIndex',
  'createCollection',
  'createEncryptedCollection'
])

/** Method names that look like writes, for methods added by later runtime versions. */
const WRITE_LIKE = /^(insert|update|delete|replace|drop|create|rename|bulk|findOneAnd|initialize)/i

const NEW_CONNECTION_METHODS = new Set(['getNewConnection'])

/** Commands allowed while read-only (lower case). Anything else is refused. */
const READ_COMMANDS = new Set(
  [
    'aggregate',
    'buildInfo',
    'collStats',
    'connPoolStats',
    'connectionStatus',
    'count',
    'currentOp',
    'dataSize',
    'dbHash',
    'dbStats',
    'distinct',
    'endSessions',
    'explain',
    'features',
    'find',
    'getCmdLineOpts',
    'getDefaultRWConcern',
    'getLog',
    'getMore',
    'getParameter',
    'hello',
    'hostInfo',
    'isMaster',
    'killCursors',
    'listCollections',
    'listCommands',
    'listDatabases',
    'listIndexes',
    'listSearchIndexes',
    'listShards',
    'lockInfo',
    'ping',
    'replSetGetConfig',
    'replSetGetStatus',
    'rolesInfo',
    'serverStatus',
    'shardingState',
    'startSession',
    'top',
    'usersInfo',
    'whatsmyuri'
  ].map((name) => name.toLowerCase())
)

/** Commands that read documents and accept `maxTimeMS`. */
const TIMED_COMMANDS = new Set(['aggregate', 'count', 'distinct', 'find', 'dbhash', 'datasize'])

/**
 * Index of the options argument of the read methods that accept `maxTimeMS`. Cursor
 * methods get the limit through the cursor's own setter instead (`CURSOR_METHODS`), so a
 * later `.maxTimeMS()` in the code replaces it.
 */
const TIMED_METHODS: Record<string, number> = {
  count: 3,
  countDocuments: 3,
  distinct: 4,
  estimatedDocumentCount: 2
}

const CURSOR_METHODS = new Set(['find', 'aggregate', 'aggregateDb'])

interface TimedCursor {
  maxTimeMS(value: number): unknown
}

function isTimedCursor(value: unknown): value is TimedCursor {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<TimedCursor>).maxTimeMS === 'function'
  )
}

function hasOwnTimeLimit(options: unknown): boolean {
  return isDoc(options) && options['maxTimeMS'] !== undefined && options['maxTimeMS'] !== null
}

const RUN_COMMAND_METHODS = new Set(['runCommand', 'runCommandWithCheck', 'runCursorCommand'])

type Doc = Record<string, unknown>

function isDoc(value: unknown): value is Doc {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True when a pipeline contains a stage that writes (`$out`, `$merge`). */
export function hasWriteStage(pipeline: unknown): boolean {
  if (!Array.isArray(pipeline)) return false
  return pipeline.some((stage) => isDoc(stage) && ('$out' in stage || '$merge' in stage))
}

function commandName(spec: unknown): string {
  if (!isDoc(spec)) return ''
  return Object.keys(spec)[0] ?? ''
}

function withTimeLimit(options: unknown, limit: number): Doc {
  const base = isDoc(options) ? options : {}
  if (base['maxTimeMS'] !== undefined && base['maxTimeMS'] !== null) return base
  return { ...base, maxTimeMS: limit }
}

/** Checks a command while read-only; returns the command to send (maybe with a time limit). */
export function guardCommand(spec: unknown, state: GuardState): unknown {
  if (!state.readOnly) return spec
  const name = commandName(spec)
  const lower = name.toLowerCase()
  if (!READ_COMMANDS.has(lower)) throw new ShellLockedError(name || 'command')
  const doc = spec as Doc
  if (lower === 'aggregate' && hasWriteStage(doc['pipeline'])) {
    throw new ShellLockedError('$out/$merge')
  }
  if (lower === 'explain' && isDoc(doc['explain'])) {
    // explain runs the inner command's plan; a write inside is not executed, but $out /
    // $merge with executionStats would be: refuse them like the command itself.
    const inner = doc['explain']
    if (commandName(inner).toLowerCase() === 'aggregate' && hasWriteStage(inner['pipeline'])) {
      throw new ShellLockedError('$out/$merge')
    }
  }
  if (state.timeLimitMs > 0 && TIMED_COMMANDS.has(lower) && doc['maxTimeMS'] === undefined) {
    return { ...doc, maxTimeMS: state.timeLimitMs }
  }
  return spec
}

/**
 * Non-function members of the service provider that shell-api reads. Everything else stays
 * hidden: the driver client (`mongoClient`), the client options with the credentials
 * (`currentClientOptions`), the URI, the caches of driver objects, the event bus.
 */
const PROVIDER_VALUES = new Set(['platform', 'initialDb', 'bsonLibrary', 'baseCmdOptions'])

/** Methods never reachable: they hand out the client or encryption objects holding secrets. */
const HIDDEN_METHODS = new Set(['createClientEncryption', 'getFleOptions', 'constructor'])

interface RawClientLike {
  options?: { tls?: unknown; serverApi?: unknown }
}

/**
 * What `getRawClient()` returns to shell-api: only the two options it reads (the API
 * version for autocompletion, TLS for an error hint), never the client.
 */
function rawClientStub(client: unknown): { options: { tls: boolean; serverApi?: unknown } } {
  const options = (client as RawClientLike | null | undefined)?.options
  const serverApi = options?.serverApi
  return {
    options: {
      tls: options?.tls === true,
      ...(serverApi && typeof serverApi === 'object' ? { serverApi: { ...serverApi } } : {})
    }
  }
}

/**
 * Wraps a service provider. `state` is read on every call, so locking and unlocking apply
 * to the running session at once.
 *
 * The wrapper is also what keeps the driver out of reach of user code (rule 5), in both
 * read-only and read-write sessions: only the provider's methods and the few values
 * shell-api reads are visible (no symbol keys, no underscore members, no prototype), and the
 * driver objects its methods return are shielded (`driver-shield.ts`).
 */
export function guardServiceProvider<T extends object>(provider: T, state: () => GuardState): T {
  const visible = (key: string | symbol): key is string => {
    if (typeof key !== 'string' || key.startsWith('_') || HIDDEN_METHODS.has(key)) return false
    const value: unknown = Reflect.get(provider, key, provider)
    return typeof value === 'function' || PROVIDER_VALUES.has(key)
  }
  const refuse = (): boolean => false
  const proxy: T = new Proxy(provider, {
    get(target, key) {
      if (!visible(key)) return undefined
      const value: unknown = Reflect.get(target, key, target)
      if (typeof value !== 'function') return value
      const method = value as (...args: unknown[]) => unknown
      return (...callArgs: unknown[]): unknown => {
        const current = state()
        if (!current.allowNewConnections && NEW_CONNECTION_METHODS.has(key)) {
          throw new ShellNewConnectionError()
        }
        const args = callArgs.map((arg) => unwrapArgument(arg))
        if (current.readOnly) {
          if (WRITE_METHODS.has(key) || WRITE_LIKE.test(key)) {
            throw new ShellLockedError(key)
          }
          if (RUN_COMMAND_METHODS.has(key)) {
            args[1] = guardCommand(args[1], current)
          } else if (key === 'aggregate' || key === 'aggregateDb') {
            const pipeline = args[key === 'aggregate' ? 2 : 1]
            if (hasWriteStage(pipeline)) throw new ShellLockedError('$out/$merge')
          }
          const optionsIndex = TIMED_METHODS[key]
          if (optionsIndex !== undefined && current.timeLimitMs > 0) {
            while (args.length < optionsIndex) args.push(undefined)
            args[optionsIndex] = withTimeLimit(args[optionsIndex], current.timeLimitMs)
          }
        }
        const result = method.apply(target, args)
        if (key === 'getRawClient') return rawClientStub(result)
        if (key === 'getNewConnection') {
          // The new provider is guarded like this one (same state).
          return Promise.resolve(result).then((created) =>
            typeof created === 'object' && created !== null
              ? guardServiceProvider(created, state)
              : created
          )
        }
        if (
          current.readOnly &&
          current.timeLimitMs > 0 &&
          CURSOR_METHODS.has(key) &&
          !hasOwnTimeLimit(args[key === 'aggregateDb' ? 2 : 3]) &&
          isTimedCursor(result)
        ) {
          result.maxTimeMS(current.timeLimitMs)
        }
        return shieldResult(result)
      }
    },
    has: (_target, key) => visible(key),
    ownKeys: (target) => Reflect.ownKeys(target).filter((key) => visible(key)),
    getOwnPropertyDescriptor(target, key) {
      if (!visible(key)) return undefined
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
      if (descriptor && typeof descriptor.value === 'function') return undefined
      return descriptor
    },
    // The provider's class (and `connect`, which opens unguarded clients) stays hidden.
    getPrototypeOf: () => null,
    set: refuse,
    defineProperty: refuse,
    deleteProperty: refuse,
    setPrototypeOf: refuse,
    preventExtensions: refuse
  })
  return proxy
}
