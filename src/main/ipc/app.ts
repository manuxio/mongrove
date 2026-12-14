import { IPC } from '@shared/ipc-contract'
import type { AppInfo } from '@shared/types/settings'
import { noRequest, type IpcRegistrar } from './handler'

export function registerAppIpc(registrar: IpcRegistrar, getAppInfo: () => AppInfo): void {
  registrar.handle(IPC.app.getInfo, () => getAppInfo(), noRequest)
}
