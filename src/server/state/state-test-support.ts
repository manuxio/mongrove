/**
 * Test helpers for the shared state database (not imported by production code): a
 * mongodb-memory-server per test file, and a fresh database name per test.
 */
import { randomBytes } from 'node:crypto'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { aesGcmEncryptor, type BinaryEncryptor } from '../secrets/aes-gcm-encryptor'
import { MongoState } from './mongo-state'
import { sharedState, type ServerState } from './server-state'

let counter = 0

/** A database name nobody used yet in this process. */
export function freshDatabase(): string {
  counter++
  return `state_${process.pid}_${counter}_${randomBytes(3).toString('hex')}`
}

export async function startMongo(): Promise<MongoMemoryServer> {
  return MongoMemoryServer.create()
}

/** A `MongoState` on `database`, polling every 25 ms. */
export function connectState(uri: string, database: string): Promise<MongoState> {
  return MongoState.connect({ uri, database, pollMs: 25, log: () => undefined })
}

/** A shared `ServerState` (as one replica would open it). */
export async function openSharedState(
  uri: string,
  database: string,
  options: { dataDir: string; encryptor?: BinaryEncryptor; log?: (message: string) => void }
): Promise<ServerState> {
  const mongo = await connectState(uri, database)
  return sharedState(mongo, {
    dataDir: options.dataDir,
    encryptor: options.encryptor ?? aesGcmEncryptor(randomBytes(32)),
    log: options.log ?? (() => undefined)
  })
}
