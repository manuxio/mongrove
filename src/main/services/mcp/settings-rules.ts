/**
 * Request validation and rules shared by the desktop app and server mode for the MCP
 * channels both of them serve: write confirmations and per-connection MCP settings.
 */
import { ConnectionValidationError, validateMcpSettings } from '@shared/connections/validate'
import type { ConnectionConfig } from '@shared/types/connection'
import {
  MCP_ERROR_CODES,
  type McpConfirmAnswer,
  type McpConnectionSettings,
  type SetMcpConnectionSettingsRequest
} from '@shared/types/mcp'
import type { MongoClient } from 'mongodb'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import { plainObjectRequest } from '../../ipc/handler'
import { toQueryError } from '../query/mongo-errors'

const MAX_ID = 128

export function idString(value: unknown, field: string, max = MAX_ID): string {
  if (typeof value !== 'string' || value === '' || value.length > max) {
    throw invalidRequest(`${field} must be a non-empty string of at most ${max} characters`)
  }
  return value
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

function validateSettings(raw: unknown): McpConnectionSettings {
  try {
    return validateMcpSettings(raw, 'none', 'settings')
  } catch (error) {
    if (error instanceof ConnectionValidationError) throw invalidRequest(error.message)
    throw error
  }
}

/**
 * The settings to store for `config` (features/mcp-server.md, "Turning it on"): a
 * production connection is raised to read and write only with its name typed, and always
 * confirms writes. Throws `errors:mcp.confirmName` otherwise.
 */
export function applyMcpConnectionSettings(
  config: ConnectionConfig,
  request: Pick<SetMcpConnectionSettingsRequest, 'settings' | 'confirmName'>
): McpConnectionSettings {
  const production = config.appearance.environment === 'production'
  const wasWritable = config.mcp?.level === 'readwrite'
  if (
    production &&
    request.settings.level === 'readwrite' &&
    !wasWritable &&
    request.confirmName !== config.name
  ) {
    throw new IpcRequestError(MCP_ERROR_CODES.confirmName, 'Type the connection name')
  }
  return validateMcpSettings(request.settings, config.appearance.environment)
}

/** Database names of a connection, sorted (to choose the exposed ones). */
export async function listDatabaseNames(client: MongoClient): Promise<string[]> {
  const admin = client.db('admin').admin()
  try {
    let listed: { name: string }[]
    try {
      listed = (await admin.listDatabases({ nameOnly: true })).databases
    } catch {
      listed = (await admin.listDatabases({ nameOnly: true, authorizedDatabases: true })).databases
    }
    return listed.map((db) => db.name).sort()
  } catch (error) {
    throw toQueryError(error)
  }
}
