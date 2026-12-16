import { IPC_EVENTS } from '@shared/ipc-contract'
import type { HistoryService } from '../services/history/history-service'
import type { LibraryService } from '../services/library/library-service'
import type { SettingsService } from '../services/settings/settings-service'
import type { Broadcaster, IpcRegistrar } from './handler'
import { registerHistoryIpc } from './history'
import { registerLibraryIpc } from './library'

export interface HistoryLibraryDependencies {
  history: HistoryService
  library: LibraryService
  settings: SettingsService
  broadcast: Broadcaster
}

/**
 * Desktop app: one history and one library shared by every window. Changes are broadcast to
 * all windows; a lower history limit in Settings trims the history at once. Returns a
 * function that removes the event wiring.
 */
export function registerHistoryLibraryIpc(
  registrar: IpcRegistrar,
  { history, library, settings, broadcast }: HistoryLibraryDependencies
): () => void {
  registerHistoryIpc(registrar, () => history)
  registerLibraryIpc(registrar, () => Promise.resolve({ library, history }))
  const unsubscribers = [
    history.onChange((change) => broadcast(IPC_EVENTS.history.changed, change)),
    library.onChange((value) => broadcast(IPC_EVENTS.library.changed, value)),
    settings.onChange(() => history.applyLimit())
  ]
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
}
