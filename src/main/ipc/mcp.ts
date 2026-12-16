import { IPC } from '@shared/ipc-contract'
import type { McpClientApprovalAnswer, McpClientNameRequest } from '@shared/types/mcp'
import type { ConnectionServices } from '../services/connections'
import type { DesktopMcpService } from '../services/mcp/desktop/desktop-mcp-service'
import type { DesktopPrompts } from '../services/mcp/desktop/desktop-prompts'
import { validateDesktopUpdate } from '../services/mcp/desktop/desktop-settings'
import {
  applyMcpConnectionSettings,
  idString,
  listDatabaseNames,
  validateConfirmAnswer,
  validateSetConnectionSettingsRequest
} from '../services/mcp/settings-rules'
import { validateConnectionIdRequest } from './connections'
import { IpcRequestError, invalidRequest } from './errors'
import { noRequest, plainObjectRequest, type IpcRegistrar } from './handler'

export interface McpIpcDependencies {
  service: DesktopMcpService
  prompts: DesktopPrompts
  connections: Pick<ConnectionServices, 'store' | 'secrets' | 'manager'>
}

export function validateClientNameRequest(raw: unknown): McpClientNameRequest {
  return { name: idString(plainObjectRequest(raw)['name'], 'name', 200) }
}

export function validateApprovalAnswer(raw: unknown): McpClientApprovalAnswer {
  const o = plainObjectRequest(raw)
  if (typeof o['allow'] !== 'boolean') throw invalidRequest('allow must be a boolean')
  return { id: idString(o['id'], 'id'), allow: o['allow'] }
}

/**
 * The desktop app's `mcp:*` channels (features/mcp-server.md): Settings › MCP server, the
 * token, allowed clients, approvals and confirmations, and the per-connection settings
 * (production rules shared with server mode).
 */
export function registerMcpIpc(registrar: IpcRegistrar, deps: McpIpcDependencies): void {
  const { service, prompts, connections } = deps
  registrar.handle(IPC.mcp.desktopStatus, () => service.status(), noRequest)
  registrar.handle(IPC.mcp.desktopUpdate, (update) => service.update(update), validateDesktopUpdate)
  registrar.handle(IPC.mcp.revealToken, () => service.token(), noRequest)
  registrar.handle(IPC.mcp.rotateToken, () => service.rotateToken(), noRequest)
  registrar.handle(
    IPC.mcp.revokeClient,
    ({ name }) => service.revokeClient(name),
    validateClientNameRequest
  )
  registrar.handle(
    IPC.mcp.answerClientApproval,
    (answer) => prompts.answerApproval(answer),
    validateApprovalAnswer
  )
  registrar.handle(IPC.mcp.pendingPrompts, () => prompts.pending(), noRequest)
  registrar.handle(
    IPC.mcp.answerConfirmation,
    (answer) => prompts.answerConfirmation(answer),
    validateConfirmAnswer
  )
  registrar.handle(
    IPC.mcp.setConnectionSettings,
    async ({ connectionId, settings, confirmName }) => {
      const config = connections.store.require(connectionId)
      const mcp = applyMcpConnectionSettings(config, { settings, confirmName })
      const saved = await connections.store.save({ ...config, mcp })
      return { config: saved, secrets: connections.secrets.flags(saved.id) }
    },
    validateSetConnectionSettingsRequest
  )
  registrar.handle(
    IPC.mcp.connectionDatabases,
    async ({ connectionId }) => {
      connections.store.require(connectionId)
      const status = await connections.manager.connect(connectionId)
      if (status.state !== 'connected' && status.error) {
        throw new IpcRequestError(status.error.code, status.error.message)
      }
      return listDatabaseNames(connections.manager.getClient(connectionId))
    },
    validateConnectionIdRequest
  )
}
