/**
 * Where the server keeps its state (features/server-replicas.md): the data folder (one
 * replica, the default) or, with `MONGROVE_STATE_MONGODB_URI`, a shared MongoDB database
 * that lets several replicas run behind one ingress.
 */
import type { AttemptLimiter, UnknownLockouts } from '../auth/local/rate-limit'
import type { SetupCodeOptions, SetupCodeSource } from '../auth/local/setup-code'
import type { SessionBackend } from '../auth/session-store'
import type { ServerConfig } from '../config'
import type { BinaryEncryptor } from '../secrets/aes-gcm-encryptor'
import type { UploadBlobs } from '../uploads/upload-store'
import { FileDocumentBackend, type DocumentBackend } from './document-backend'
import { migrateFileState } from './migrate'
import { MongoDocumentBackend } from './mongo-documents'
import { MongoAttemptWindow, MongoLockouts } from './mongo-rate-limit'
import { MongoSessionBackend } from './mongo-sessions'
import { MongoSetupCode } from './mongo-setup-code'
import { MongoState } from './mongo-state'
import { MongoUploadBlobs } from './mongo-uploads'

export interface ServerState {
  /** True with the shared state database. */
  readonly shared: boolean
  readonly documents: DocumentBackend
  /** Absent: sessions in memory. */
  readonly sessions?: SessionBackend
  /** Absent: files in the data folder. */
  readonly uploads?: UploadBlobs
  /** Absent: in memory. */
  readonly lockouts?: UnknownLockouts
  readonly limiter?: (limit?: { max: number; windowMs: number }) => AttemptLimiter
  readonly setupCode?: (options: SetupCodeOptions) => SetupCodeSource
  /** How often cached sessions are checked against the shared store. */
  readonly sweepMs?: number
  /** The database connection (shared only; tests use it to poll at once). */
  readonly mongo?: MongoState
  /** True when the state store is usable (`/readyz`). */
  ping(): Promise<boolean>
  close(): Promise<void>
}

/** The data-folder state of one replica. */
export function fileState(dataDir: string): ServerState {
  return {
    shared: false,
    documents: new FileDocumentBackend(dataDir),
    ping: () => Promise.resolve(true),
    close: () => Promise.resolve()
  }
}

/** The shared state over an open `MongoState` (migrates the data folder first, once). */
export async function sharedState(
  mongo: MongoState,
  options: { dataDir: string; encryptor: BinaryEncryptor; log: (message: string) => void }
): Promise<ServerState> {
  const documents = MongoDocumentBackend.create(mongo)
  await migrateFileState(mongo, documents, options.dataDir, options.log)
  return {
    shared: true,
    documents,
    sessions: new MongoSessionBackend(mongo, options.encryptor),
    uploads: new MongoUploadBlobs(mongo),
    lockouts: new MongoLockouts(mongo),
    limiter: (limit) =>
      limit
        ? new MongoAttemptWindow(mongo, limit.max, limit.windowMs)
        : new MongoAttemptWindow(mongo),
    setupCode: (codeOptions) => new MongoSetupCode(mongo, options.encryptor, codeOptions),
    sweepMs: mongo.pollMs,
    mongo,
    ping: () => mongo.ping(),
    close: () => mongo.close()
  }
}

/** The state of `config`: shared when `config.state` is set, otherwise the data folder. */
export async function openServerState(
  config: Pick<ServerConfig, 'dataDir' | 'state'>,
  encryptor: BinaryEncryptor,
  log: (message: string) => void
): Promise<ServerState> {
  if (!config.state) return fileState(config.dataDir)
  const mongo = await MongoState.connect({
    uri: config.state.uri,
    database: config.state.database,
    pollMs: config.state.pollMs,
    log
  })
  try {
    const state = await sharedState(mongo, { dataDir: config.dataDir, encryptor, log })
    log(
      `[state] shared state in the MongoDB database "${config.state.database}" ` +
        `(replica ${mongo.replicaId}, changes by ${mongo.feedMode === 'changeStream' ? 'change stream' : `polling every ${mongo.pollMs} ms`})`
    )
    return state
  } catch (error) {
    await mongo.close().catch(() => undefined)
    throw error
  }
}
