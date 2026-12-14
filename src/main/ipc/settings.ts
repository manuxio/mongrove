import { IPC } from '@shared/ipc-contract'
import type { SettingsPatch } from '@shared/types/settings'
import type { SettingsService } from '../services/settings/settings-service'
import { sanitizeSettingsPatch } from '../services/settings/settings-validation'
import { invalidRequest } from './errors'
import { noRequest, plainObjectRequest, type IpcRegistrar } from './handler'

/**
 * Validates the `settings:set` request: it must be a plain object. Unknown keys and invalid
 * values are dropped, nested groups (`query`, `reconnect`, `workspaceColor`) are merged field
 * by field (the response tells the renderer what was actually applied).
 */
export function validateSettingsPatch(raw: unknown): SettingsPatch {
  const patch: SettingsPatch | null = sanitizeSettingsPatch(plainObjectRequest(raw))
  if (patch === null) throw invalidRequest('Settings patch must be an object')
  return patch
}

export function registerSettingsIpc(registrar: IpcRegistrar, settings: SettingsService): void {
  registrar.handle(IPC.settings.get, () => settings.get(), noRequest)
  registrar.handle(IPC.settings.set, (patch) => settings.set(patch), validateSettingsPatch)
}
