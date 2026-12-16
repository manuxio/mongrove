import { IPC } from '@shared/ipc-contract'
import { parseSemver } from '@shared/semver'
import type { UpdateSkipRequest } from '@shared/types/updates'
import type { UpdateService } from '../services/updates/update-service'
import { invalidRequest } from './errors'
import { noRequest, plainObjectRequest, type IpcRegistrar } from './handler'

const MAX_VERSION_LENGTH = 64

export function validateUpdateSkipRequest(raw: unknown): UpdateSkipRequest {
  const version = plainObjectRequest(raw)['version']
  if (
    typeof version !== 'string' ||
    version.length > MAX_VERSION_LENGTH ||
    parseSemver(version) === null
  ) {
    throw invalidRequest('version must be a semantic version')
  }
  return { version }
}

/** The desktop update check (features/update-check.md). Not registered in server mode. */
export function registerUpdatesIpc(registrar: IpcRegistrar, service: UpdateService): void {
  registrar.handle(IPC.updates.status, () => service.status(), noRequest)
  registrar.handle(IPC.updates.check, () => service.check(), noRequest)
  registrar.handle(
    IPC.updates.skip,
    ({ version }) => service.skip(version),
    validateUpdateSkipRequest
  )
}
