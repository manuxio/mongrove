import { usesPassword, usesSessionToken } from '@shared/connections/auth-mechanisms'
import {
  ConnectionValidationError,
  validateConnectionConfig,
  validateSecretsPatch
} from '@shared/connections/validate'
import {
  IPC,
  IPC_EVENTS,
  type ConnectionIdRequest,
  type SaveConnectionRequest,
  type TestConnectionRequest
} from '@shared/ipc-contract'
import type { ConnectionTestResult, SavedConnection } from '@shared/types/connection'
import type { ConnectionManager } from '../services/connections/connection-manager'
import type { ConnectionStore } from '../services/connections/connection-store'
import type { SecretStore } from '../services/secrets/secret-store'
import { invalidRequest } from './errors'
import { noRequest, plainObjectRequest, type Broadcaster, type IpcRegistrar } from './handler'

export interface ConnectionsIpcDeps {
  store: ConnectionStore
  secrets: SecretStore
  manager: ConnectionManager
  broadcast: Broadcaster
  now?: () => Date
}

function guard<T>(validate: () => T): T {
  try {
    return validate()
  } catch (error) {
    if (error instanceof ConnectionValidationError) throw invalidRequest(error.message)
    throw error
  }
}

export function validateSaveRequest(raw: unknown): SaveConnectionRequest {
  const o = plainObjectRequest(raw)
  return guard(() => ({
    config: validateConnectionConfig(o['config']),
    secrets: validateSecretsPatch(o['secrets'])
  }))
}

export function validateTestRequest(raw: unknown): TestConnectionRequest {
  return validateSaveRequest(raw)
}

export function validateConnectionIdRequest(raw: unknown): ConnectionIdRequest {
  const id = plainObjectRequest(raw)['connectionId']
  if (typeof id !== 'string' || id === '' || id.length > 128) {
    throw invalidRequest('connectionId must be a non-empty string')
  }
  return { connectionId: id }
}

export interface ConnectionOpsDeps {
  store: ConnectionStore
  secrets: SecretStore
  manager: ConnectionManager
  now?: () => Date
}

/**
 * Connection management (save, delete, duplicate, test), shared by the desktop IPC and the
 * server, which adds its own authorization and events around them. Results never contain
 * secret values, only `SecretFlags`.
 */
export function createConnectionOps(deps: ConnectionOpsDeps): {
  saved: (id: string) => SavedConnection
  list: () => SavedConnection[]
  save: (request: SaveConnectionRequest) => Promise<SavedConnection>
  remove: (connectionId: string) => Promise<void>
  duplicate: (connectionId: string) => Promise<SavedConnection>
  test: (request: TestConnectionRequest) => Promise<ConnectionTestResult>
} {
  const { store, secrets, manager } = deps
  const now = deps.now ?? (() => new Date())
  const saved = (id: string): SavedConnection => ({
    config: store.require(id),
    secrets: secrets.flags(id)
  })
  return {
    saved,
    list: () => store.list().map((config) => ({ config, secrets: secrets.flags(config.id) })),
    async save({ config, secrets: patch }) {
      const existing = store.get(config.id)
      // Fields owned by main are kept from the stored copy.
      if (existing) {
        config.createdAt = existing.createdAt
        if (existing.lastConnectedAt) config.lastConnectedAt = existing.lastConnectedAt
        else delete config.lastConnectedAt
      } else {
        delete config.lastConnectedAt
      }
      // Secrets the mechanism does not use are dropped (features/auth-mechanisms.md).
      const stored = secrets.flags(config.id)
      const cleaned = { ...patch }
      if (!usesPassword(config.auth) && (stored.password || patch.password)) {
        cleaned.password = null
      }
      if (!usesSessionToken(config.auth) && (stored.awsSessionToken || patch.awsSessionToken)) {
        cleaned.awsSessionToken = null
      }
      // Secrets first: if encryption is unavailable nothing is saved.
      await secrets.apply(config.id, cleaned)
      await store.save(config)
      return saved(config.id)
    },
    async remove(connectionId) {
      await manager.disconnect(connectionId)
      await secrets.delete(connectionId)
      await store.delete(connectionId)
    },
    async duplicate(connectionId) {
      store.require(connectionId)
      const copy = await store.duplicate(connectionId, now())
      try {
        await secrets.copy(connectionId, copy.id)
      } catch (error) {
        await store.delete(copy.id).catch(() => undefined)
        throw error
      }
      return saved(copy.id)
    },
    test: ({ config, secrets: patch }) => manager.test(config, patch)
  }
}

/**
 * Registers the `connections:*` handlers and wires `connections:changed` / `connections:status`.
 * Returns a function that removes the event wiring. Payloads never contain secret values, only
 * `SecretFlags`.
 */
export function registerConnectionsIpc(
  registrar: IpcRegistrar,
  deps: ConnectionsIpcDeps
): () => void {
  const { store, manager } = deps
  const ops = createConnectionOps(deps)
  const broadcastList = (): void => deps.broadcast(IPC_EVENTS.connections.changed, ops.list())

  registrar.handle(IPC.connections.list, ops.list, noRequest)
  registrar.handle(IPC.connections.save, ops.save, validateSaveRequest)
  registrar.handle(
    IPC.connections.delete,
    ({ connectionId }) => ops.remove(connectionId),
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.duplicate,
    async ({ connectionId }) => {
      const copy = await ops.duplicate(connectionId)
      // The store already broadcast before the secrets were copied: send the flags too.
      broadcastList()
      return copy
    },
    validateConnectionIdRequest
  )
  registrar.handle(IPC.connections.test, ops.test, validateTestRequest)

  registrar.handle(
    IPC.connections.connect,
    ({ connectionId }) => manager.connect(connectionId),
    validateConnectionIdRequest
  )

  registrar.handle(
    IPC.connections.disconnect,
    ({ connectionId }) => manager.disconnect(connectionId),
    validateConnectionIdRequest
  )

  registrar.handle(
    IPC.connections.reconnect,
    ({ connectionId }) => manager.reconnect(connectionId),
    validateConnectionIdRequest
  )

  registrar.handle(IPC.connections.statuses, () => manager.statuses(), noRequest)

  const unsubscribers = [
    store.onChange(broadcastList),
    manager.onStatus((status) => deps.broadcast(IPC_EVENTS.connections.status, status))
  ]
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
}
