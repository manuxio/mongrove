import { IPC, type ConnectionIdRequest, type DatabaseRef } from '@shared/ipc-contract'
import type { CollectionRef } from '@shared/types/explorer'
import type { ExplorerService } from '../services/explorer/explorer-service'
import { invalidRequest } from './errors'
import { plainObjectRequest, type IpcRegistrar } from './handler'

const MAX_NAME_LENGTH = 1024

/** A required, non-empty string field of a request. */
export function requireName(
  request: Record<string, unknown>,
  field: string,
  maxLength = MAX_NAME_LENGTH
): string {
  const value = request[field]
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw invalidRequest(`${field} must be a non-empty string of at most ${maxLength} characters`)
  }
  return value
}

export function validateConnectionIdRequest(raw: unknown): ConnectionIdRequest {
  const request = plainObjectRequest(raw)
  return { connectionId: requireName(request, 'connectionId') }
}

export function validateDatabaseRef(raw: unknown): DatabaseRef {
  const request = plainObjectRequest(raw)
  return {
    connectionId: requireName(request, 'connectionId'),
    database: requireName(request, 'database')
  }
}

export function validateCollectionRef(raw: unknown): CollectionRef {
  const request = plainObjectRequest(raw)
  return {
    connectionId: requireName(request, 'connectionId'),
    database: requireName(request, 'database'),
    collection: requireName(request, 'collection')
  }
}

export function registerExplorerIpc(registrar: IpcRegistrar, explorer: ExplorerService): void {
  registrar.handle(
    IPC.explorer.listDatabases,
    ({ connectionId }) => explorer.listDatabases(connectionId),
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.explorer.databaseContents,
    ({ connectionId, database }) => explorer.databaseContents(connectionId, database),
    validateDatabaseRef
  )
  registrar.handle(
    IPC.explorer.listIndexes,
    (ref) => explorer.listIndexes(ref),
    validateCollectionRef
  )
  registrar.handle(
    IPC.explorer.estimatedCount,
    (ref) => explorer.estimatedCount(ref),
    validateCollectionRef
  )
}
