import { IPC } from '@shared/ipc-contract'
import type { RemoveHostKeyRequest, TrustHostKeyRequest } from '@shared/types/ssh-host-keys'
import type { KnownHostsStore } from '../services/connections/known-hosts-store'
import { invalidRequest } from './errors'
import { noRequest, plainObjectRequest, type IpcRegistrar } from './handler'

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/
const KEY_TYPE = /^[\x21-\x7e]{1,64}$/

function hostPort(o: Record<string, unknown>): RemoveHostKeyRequest {
  const host = o['host']
  const port = o['port']
  if (typeof host !== 'string' || host.trim() === '' || host.length > 255) {
    throw invalidRequest('host must be a non-empty string')
  }
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw invalidRequest('port must be an integer between 1 and 65535')
  }
  return { host, port }
}

export function validateRemoveHostKeyRequest(raw: unknown): RemoveHostKeyRequest {
  return hostPort(plainObjectRequest(raw))
}

export function validateTrustHostKeyRequest(raw: unknown): TrustHostKeyRequest {
  const o = plainObjectRequest(raw)
  const { host, port } = hostPort(o)
  const keyType = o['keyType']
  const fingerprint = o['fingerprint']
  const replace = o['replace']
  if (typeof keyType !== 'string' || !KEY_TYPE.test(keyType)) {
    throw invalidRequest('keyType must be an SSH key type')
  }
  if (typeof fingerprint !== 'string' || !FINGERPRINT.test(fingerprint)) {
    throw invalidRequest('fingerprint must be a SHA256 fingerprint')
  }
  if (replace !== undefined && typeof replace !== 'boolean') {
    throw invalidRequest('replace must be a boolean')
  }
  const request: TrustHostKeyRequest = { host, port, keyType, fingerprint }
  if (replace === true) request.replace = true
  return request
}

/**
 * Registers `sshHostKeys:*` (features/ssh-host-keys.md). Shared by the desktop app and the
 * server, whose channel policy limits trust and remove to admins.
 */
export function registerSshHostKeysIpc(registrar: IpcRegistrar, knownHosts: KnownHostsStore): void {
  registrar.handle(IPC.sshHostKeys.list, () => knownHosts.list(), noRequest)
  registrar.handle(
    IPC.sshHostKeys.trust,
    (request) => knownHosts.trust(request),
    validateTrustHostKeyRequest
  )
  registrar.handle(
    IPC.sshHostKeys.remove,
    ({ host, port }) => knownHosts.remove(host, port),
    validateRemoveHostKeyRequest
  )
}
