/**
 * Admin IPC of local accounts (features/local-auth.md, "Users created by the
 * administrator"): create with a temporary password, reset password, reset authenticator,
 * disable / enable. Global admins only (`CHANNEL_POLICY`); only with `MONGROVE_AUTH=local`.
 * The configured administrator, and the admin on themselves, are refused. Every change ends
 * the user's sessions; disabling the account or resetting its password also revokes its MCP
 * tokens and connected clients.
 */
import { IPC } from '@shared/ipc-contract'
import {
  isLocalUsername,
  type CreateLocalUserRequest,
  type LocalUserRequest,
  type SetLocalUserDisabledRequest
} from '@shared/types/auth'
import { ADMIN_ERROR_CODES } from '@shared/types/ipc'
import { IpcRequestError, invalidRequest } from '../../../main/ipc/errors'
import { plainObjectRequest } from '../../../main/ipc/handler'
import type { AccessStore } from '../../access/access-store'
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH } from '../../config'
import { requireUser, type ServerRegistrar } from '../../ipc/server-registrar'
import type { SessionStore } from '../session-store'
import { LocalAccountError, type LocalUserStore } from './local-user-store'

export interface LocalAuthIpcDeps {
  /** Null unless `MONGROVE_AUTH=local`: every call is refused. */
  local: LocalUserStore | null
  /** `MONGROVE_LOCAL_ADMIN`. */
  configuredAdmin: string | null
  access: AccessStore
  sessions: SessionStore
  /** Revokes every MCP token and connected client of a user. */
  revokeCredentials: (sub: string) => Promise<void>
  log: (message: string) => void
}

function username(request: Record<string, unknown>): string {
  const value = typeof request['sub'] === 'string' ? request['sub'].trim().toLowerCase() : ''
  if (!isLocalUsername(value)) {
    throw new IpcRequestError(
      ADMIN_ERROR_CODES.invalidUsername,
      'sub must be 1 to 64 lowercase letters, digits, ".", "_" and "-"'
    )
  }
  return value
}

function optionalText(
  request: Record<string, unknown>,
  field: string,
  max: number
): string | undefined {
  const value = request[field]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.length > max) {
    throw invalidRequest(`${field} must be a string of at most ${max} characters`)
  }
  return value.trim() === '' ? undefined : value.trim()
}

export function validateCreateLocalUserRequest(raw: unknown): CreateLocalUserRequest {
  const request = plainObjectRequest(raw)
  const result: CreateLocalUserRequest = { sub: username(request) }
  const name = optionalText(request, 'name', MAX_NAME_LENGTH)
  const email = optionalText(request, 'email', MAX_EMAIL_LENGTH)
  if (name !== undefined) result.name = name
  if (email !== undefined) result.email = email
  return result
}

export function validateLocalUserRequest(raw: unknown): LocalUserRequest {
  return { sub: username(plainObjectRequest(raw)) }
}

export function validateSetLocalUserDisabledRequest(raw: unknown): SetLocalUserDisabledRequest {
  const request = plainObjectRequest(raw)
  if (typeof request['disabled'] !== 'boolean') throw invalidRequest('disabled must be a boolean')
  return { sub: username(request), disabled: request['disabled'] }
}

function translate(error: unknown): unknown {
  if (error instanceof LocalAccountError) {
    return new IpcRequestError(
      error.reason === 'exists'
        ? ADMIN_ERROR_CODES.localAccountExists
        : ADMIN_ERROR_CODES.localAccountUnknown,
      error.message
    )
  }
  return error
}

export function registerLocalAuthIpc(registrar: ServerRegistrar, deps: LocalAuthIpcDeps): void {
  const store = (): LocalUserStore => {
    if (!deps.local) {
      throw new IpcRequestError(ADMIN_ERROR_CODES.localModeOnly, 'Not in local sign-in mode')
    }
    return deps.local
  }
  /** An existing account the caller may change. */
  const target = (sub: string, callerSub: string): LocalUserStore => {
    const local = store()
    if (sub === deps.configuredAdmin) {
      throw new IpcRequestError(
        ADMIN_ERROR_CODES.localAdminProtected,
        'The configured administrator is managed by the deployment'
      )
    }
    if (sub === callerSub) {
      throw new IpcRequestError(ADMIN_ERROR_CODES.localSelf, 'Use your account page')
    }
    if (!local.has(sub)) {
      throw new IpcRequestError(ADMIN_ERROR_CODES.localAccountUnknown, 'Unknown account')
    }
    return local
  }

  registrar.handle(
    IPC.admin.createLocalUser,
    async ({ sub, name, email }, event) => {
      const caller = requireUser(event).user.sub
      const local = store()
      if (sub === deps.configuredAdmin) {
        throw new IpcRequestError(
          ADMIN_ERROR_CODES.localAdminProtected,
          'The configured administrator sets up their own account'
        )
      }
      const known = deps.access.getUser(sub)
      const temporaryPassword = await local
        .create(sub, name ?? known?.name ?? sub, email ?? known?.email)
        .catch((error: unknown) => {
          throw translate(error)
        })
      // Known to the access store at once, so groups, assignments and grants work.
      if (!deps.access.isConfiguredAdmin(sub)) await deps.access.addUser(sub, name, email)
      deps.log(`[auth] ${caller} created the local account ${sub}`)
      const user = deps.access.getUser(sub)
      if (!user) throw new Error('User not stored')
      return { user: { ...user, local: local.stateOf(sub, false) }, temporaryPassword }
    },
    validateCreateLocalUserRequest
  )

  registrar.handle(
    IPC.admin.resetLocalPassword,
    async ({ sub }, event) => {
      const caller = requireUser(event).user.sub
      const temporaryPassword = await target(sub, caller).resetPassword(sub)
      await deps.sessions.endSessionsOf(sub)
      // The old password may be known to somebody else: what it gave access to goes too.
      await deps.revokeCredentials(sub)
      deps.log(`[auth] ${caller} reset the password of ${sub}`)
      return { temporaryPassword }
    },
    validateLocalUserRequest
  )

  registrar.handle(
    IPC.admin.resetLocalTotp,
    async ({ sub }, event) => {
      const caller = requireUser(event).user.sub
      await target(sub, caller).resetTotp(sub)
      await deps.sessions.endSessionsOf(sub)
      deps.log(`[auth] ${caller} reset the authenticator of ${sub}`)
    },
    validateLocalUserRequest
  )

  registrar.handle(
    IPC.admin.setLocalUserDisabled,
    async ({ sub, disabled }, event) => {
      const caller = requireUser(event).user.sub
      await target(sub, caller).setDisabled(sub, disabled)
      if (disabled) {
        await deps.sessions.endSessionsOf(sub)
        await deps.revokeCredentials(sub)
      }
      // Open connections, shells and running operations follow (access:changed).
      deps.access.usersChanged([sub])
      deps.log(`[auth] ${caller} ${disabled ? 'disabled' : 'enabled'} the local account ${sub}`)
    },
    validateSetLocalUserDisabledRequest
  )
}
