import { IPC } from '@shared/ipc-contract'
import { ConnectionValidationError, validateMcpSettings } from '@shared/connections/validate'
import type { CurrentUser } from '@shared/types/auth'
import {
  MCP_ERROR_CODES,
  MCP_TOKEN_MAX_DAYS,
  MCP_TOKEN_NAME_MAX,
  type CreateMcpTokenRequest,
  type McpActivityQuery,
  type McpAdminRevokeRequest,
  type McpCallOutcome,
  type McpConfirmAnswer,
  type McpIdRequest,
  type McpStatus,
  type SetMcpConnectionSettingsRequest,
  type SetMcpEnabledRequest
} from '@shared/types/mcp'
import { IpcRequestError, invalidRequest } from '../../main/ipc/errors'
import { noRequest, plainObjectRequest } from '../../main/ipc/handler'
import { validateConnectionIdRequest } from '../../main/ipc/connections'
import type { ConnectionServices } from '../../main/services/connections'
import { MCP_TOOL_NAMES } from '../../main/services/mcp/tools'
import { toQueryError } from '../../main/services/query/mongo-errors'
import type { ServerConfig } from '../config'
import { connectionViewFor } from '../connections/connection-view'
import type { SharedConnections } from '../connections/shared-connections'
import { requireUser, type ServerRegistrar } from '../ipc/server-registrar'
import { MAX_ACTIVITY_LIMIT, type McpAuditLog } from './audit-log'
import type { McpCredentialStore } from './auth/credential-store'
import { mcpResourceUrl } from './auth/oauth-routes'
import type { McpConfirmBroker } from './confirm-broker'
import type { McpSwitch } from './mcp-switch'

export interface McpIpcDeps {
  config: Pick<ServerConfig, 'publicUrl'>
  mcpSwitch: McpSwitch
  credentials: McpCredentialStore
  broker: McpConfirmBroker
  audit: McpAuditLog
  connections: ConnectionServices
  shared: SharedConnections
}

const MAX_ID = 128
const MAX_CONNECTION_IDS = 1000
const OUTCOMES: readonly McpCallOutcome[] = ['ok', 'error', 'denied', 'timeout']

function idString(value: unknown, field: string, max = MAX_ID): string {
  if (typeof value !== 'string' || value === '' || value.length > max) {
    throw invalidRequest(`${field} must be a non-empty string of at most ${max} characters`)
  }
  return value
}

export function validateIdRequest(raw: unknown): McpIdRequest {
  return { id: idString(plainObjectRequest(raw)['id'], 'id') }
}

export function validateCreateTokenRequest(raw: unknown): CreateMcpTokenRequest {
  const o = plainObjectRequest(raw)
  const name = o['name']
  if (typeof name !== 'string' || name.trim() === '' || name.length > MCP_TOKEN_NAME_MAX) {
    throw invalidRequest(`name must be 1 to ${MCP_TOKEN_NAME_MAX} characters`)
  }
  const days = o['expiresInDays']
  if (
    typeof days !== 'number' ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > MCP_TOKEN_MAX_DAYS
  ) {
    throw invalidRequest(`expiresInDays must be an integer from 1 to ${MCP_TOKEN_MAX_DAYS}`)
  }
  const ids = o['connectionIds'] ?? null
  let connectionIds: string[] | null = null
  if (ids !== null) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_CONNECTION_IDS) {
      throw invalidRequest('connectionIds must be null or a non-empty array of connection ids')
    }
    connectionIds = [...new Set((ids as unknown[]).map((id) => idString(id, 'connectionIds[]')))]
  }
  if (typeof o['readOnly'] !== 'boolean') throw invalidRequest('readOnly must be a boolean')
  return { name: name.trim(), expiresInDays: days, connectionIds, readOnly: o['readOnly'] }
}

export function validateConfirmAnswer(raw: unknown): McpConfirmAnswer {
  const o = plainObjectRequest(raw)
  const decision = o['decision']
  if (decision !== 'allow' && decision !== 'deny') {
    throw invalidRequest('decision must be "allow" or "deny"')
  }
  if (o['trust'] !== undefined && typeof o['trust'] !== 'boolean') {
    throw invalidRequest('trust must be a boolean')
  }
  return { id: idString(o['id'], 'id'), decision, trust: o['trust'] === true }
}

export function validateSetEnabledRequest(raw: unknown): SetMcpEnabledRequest {
  const o = plainObjectRequest(raw)
  if (typeof o['enabled'] !== 'boolean') throw invalidRequest('enabled must be a boolean')
  return { enabled: o['enabled'] }
}

export function validateSetConnectionSettingsRequest(
  raw: unknown
): SetMcpConnectionSettingsRequest {
  const o = plainObjectRequest(raw)
  const result: SetMcpConnectionSettingsRequest = {
    connectionId: idString(o['connectionId'], 'connectionId'),
    // The environment is checked against the stored configuration by the handler.
    settings: validateSettings(o['settings'])
  }
  if (o['confirmName'] !== undefined && o['confirmName'] !== null) {
    if (typeof o['confirmName'] !== 'string' || o['confirmName'].length > 1000) {
      throw invalidRequest('confirmName must be a string')
    }
    result.confirmName = o['confirmName']
  }
  return result
}

function validateSettings(raw: unknown): SetMcpConnectionSettingsRequest['settings'] {
  try {
    return validateMcpSettings(raw, 'none', 'settings')
  } catch (error) {
    if (error instanceof ConnectionValidationError) throw invalidRequest(error.message)
    throw error
  }
}

export function validateAdminRevokeRequest(raw: unknown): McpAdminRevokeRequest {
  const o = plainObjectRequest(raw)
  if (o['kind'] !== 'token' && o['kind'] !== 'grant') {
    throw invalidRequest('kind must be "token" or "grant"')
  }
  return { kind: o['kind'], id: idString(o['id'], 'id') }
}

export function validateActivityQuery(raw: unknown): McpActivityQuery {
  const o = raw === undefined || raw === null ? {} : plainObjectRequest(raw)
  const query: McpActivityQuery = {}
  if (o['sub'] !== undefined && o['sub'] !== '') query.sub = idString(o['sub'], 'sub', 256)
  if (o['tool'] !== undefined && o['tool'] !== '') {
    if (typeof o['tool'] !== 'string' || !MCP_TOOL_NAMES.includes(o['tool'])) {
      throw invalidRequest('tool must be one of the MCP tools')
    }
    query.tool = o['tool']
  }
  if (o['outcome'] !== undefined && o['outcome'] !== '') {
    if (!(OUTCOMES as readonly unknown[]).includes(o['outcome'])) {
      throw invalidRequest(`outcome must be one of ${OUTCOMES.join(', ')}`)
    }
    query.outcome = o['outcome'] as McpCallOutcome
  }
  if (o['limit'] !== undefined) {
    const limit = o['limit']
    if (
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_ACTIVITY_LIMIT
    ) {
      throw invalidRequest(`limit must be an integer from 1 to ${MAX_ACTIVITY_LIMIT}`)
    }
    query.limit = limit
  }
  return query
}

export function mcpStatus(deps: Pick<McpIpcDeps, 'config' | 'mcpSwitch'>): McpStatus {
  return {
    enabled: deps.mcpSwitch.enabled,
    endpointUrl: mcpResourceUrl(deps.config),
    secure: deps.config.publicUrl.startsWith('https:')
  }
}

/** Registers the `mcp:*` invoke channels (policies in `CHANNEL_POLICY`). */
export function registerMcpIpc(registrar: ServerRegistrar, deps: McpIpcDeps): void {
  const { credentials, connections } = deps
  const sub = (event: Parameters<typeof requireUser>[0]): string => requireUser(event).user.sub
  const user = (event: Parameters<typeof requireUser>[0]): CurrentUser => requireUser(event).user

  registrar.handle(IPC.mcp.status, () => mcpStatus(deps), noRequest)
  registrar.handle(
    IPC.mcp.listTokens,
    (_request, event) => credentials.listTokens(sub(event)),
    noRequest
  )
  registrar.handle(
    IPC.mcp.createToken,
    (request, event) => credentials.createToken(sub(event), request),
    validateCreateTokenRequest
  )
  registrar.handle(
    IPC.mcp.revokeToken,
    ({ id }, event) => credentials.revokeToken(id, sub(event)),
    validateIdRequest
  )
  registrar.handle(
    IPC.mcp.listGrants,
    (_request, event) => credentials.listGrants(sub(event)),
    noRequest
  )
  registrar.handle(
    IPC.mcp.revokeGrant,
    ({ id }, event) => credentials.revokeGrant(id, sub(event)),
    validateIdRequest
  )
  registrar.handle(
    IPC.mcp.answerConfirmation,
    (answer, event) => deps.broker.answer(sub(event), answer),
    validateConfirmAnswer
  )

  registrar.handle(
    IPC.mcp.setEnabled,
    async ({ enabled }) => {
      await deps.mcpSwitch.set(enabled)
      return mcpStatus(deps)
    },
    validateSetEnabledRequest
  )
  registrar.handle(
    IPC.mcp.setConnectionSettings,
    async ({ connectionId, settings, confirmName }, event) => {
      const config = connections.store.require(connectionId)
      const production = config.appearance.environment === 'production'
      const wasWritable = config.mcp?.level === 'readwrite'
      if (
        production &&
        settings.level === 'readwrite' &&
        !wasWritable &&
        confirmName !== config.name
      ) {
        throw new IpcRequestError(MCP_ERROR_CODES.confirmName, 'Type the connection name')
      }
      const mcp = validateMcpSettings(settings, config.appearance.environment)
      const saved = await connections.store.save({ ...config, mcp })
      return connectionViewFor(user(event), saved, connections.secrets.flags(saved.id), 'readwrite')
    },
    validateSetConnectionSettingsRequest
  )
  registrar.handle(
    IPC.mcp.connectionDatabases,
    async ({ connectionId }) => {
      connections.store.require(connectionId)
      const client = await deps.shared.serviceClient(connectionId)
      const admin = client.db('admin').admin()
      try {
        let listed: { name: string }[]
        try {
          listed = (await admin.listDatabases({ nameOnly: true })).databases
        } catch {
          listed = (await admin.listDatabases({ nameOnly: true, authorizedDatabases: true }))
            .databases
        }
        return listed.map((db) => db.name).sort()
      } catch (error) {
        throw toQueryError(error)
      }
    },
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.mcp.listAllCredentials,
    () => ({ tokens: credentials.listTokens(), grants: credentials.listGrants() }),
    noRequest
  )
  registrar.handle(
    IPC.mcp.adminRevoke,
    ({ kind, id }) =>
      kind === 'token' ? credentials.revokeToken(id) : credentials.revokeGrant(id),
    validateAdminRevokeRequest
  )
  registrar.handle(IPC.mcp.listActivity, (query) => deps.audit.query(query), validateActivityQuery)
}
