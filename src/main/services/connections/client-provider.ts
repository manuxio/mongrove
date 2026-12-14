import type { MongoClient } from 'mongodb'
import type { ConnectionConfig } from '@shared/types/connection'

/**
 * What the explorer and query services need from the connection manager. Implemented by
 * `ConnectionManager`; tests can provide a fake backed by mongodb-memory-server.
 */
export interface ClientProvider {
  /**
   * The live client of an open connection. Throws an `IpcRequestError` with code
   * `errors:connection.notConnected` when the connection is not open.
   */
  getClient(connectionId: string): MongoClient
  /** The saved configuration (read preference, default maxTimeMS…). */
  getConfig(connectionId: string): ConnectionConfig
}
