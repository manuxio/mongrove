import { IPC_EVENTS } from '@shared/ipc-contract'
import type { InvokeEventLike, IpcRegistrar } from '../../main/ipc/handler'
import { registerHistoryIpc } from '../../main/ipc/history'
import { registerLibraryIpc } from '../../main/ipc/library'
import type { UserData, UserDataRegistry } from '../users/user-data'
import type { SocketHub } from '../ws/socket-hub'
import { requireUser } from './server-registrar'

export interface ServerHistoryLibraryDeps {
  users: UserDataRegistry
  hub: Pick<SocketHub, 'sendToUser'>
}

/**
 * Server mode: every user has their own history and saved queries (features/server-mode.md,
 * "Per-user state"). Changes go to that user's sockets only. Events are wired the first time
 * a user's data is used here; nothing changes them except these handlers.
 */
export function registerServerHistoryLibraryIpc(
  registrar: IpcRegistrar,
  { users, hub }: ServerHistoryLibraryDeps
): void {
  const wired = new WeakSet<UserData>()
  const userData = async (event: InvokeEventLike): Promise<UserData> => {
    const data = await users.get(requireUser(event).user.sub)
    if (!wired.has(data)) {
      wired.add(data)
      data.history.onChange((change) =>
        hub.sendToUser(data.sub, IPC_EVENTS.history.changed, change)
      )
      data.library.onChange((library) =>
        hub.sendToUser(data.sub, IPC_EVENTS.library.changed, library)
      )
    }
    return data
  }
  registerHistoryIpc(registrar, async (event) => (await userData(event)).history)
  registerLibraryIpc(registrar, userData)
}
