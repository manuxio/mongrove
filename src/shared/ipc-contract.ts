/**
 * Typed IPC contract between main, preload and renderer.
 *
 * - `InvokeContract`: request/response channels (`ipcRenderer.invoke` → `ipcMain.handle`).
 * - `EventContract`: events pushed by main to renderers (`webContents.send` → `ipcRenderer.on`).
 * - `MongroveApi`: the object exposed as `window.api` by the preload.
 *
 * Adding a domain: add its channel names to `IPC` / `IPC_EVENTS`, its entries to the two
 * contract maps, a section to `MongroveApi`, the handlers in `src/main/ipc/<domain>.ts` and
 * the bindings in `src/preload/index.ts`.
 *
 * BSON convention: any request or response that contains BSON values (documents, filters,
 * ids…) is typed as `EjsonPayload` (or contains `EjsonPayload` fields) both here and in
 * `MongroveApi`. The sender encodes with `toIpc` and the receiver decodes with `fromIpc`
 * (`src/shared/bson-serialize.ts`). The renderer does the encoding/decoding itself, because
 * `contextBridge` strips prototypes and would turn BSON class instances into plain objects.
 * Plain JSON values (such as settings) are sent as they are.
 *
 * Errors: handlers return an `IpcResult` envelope; the preload unwraps it and rejects with an
 * `IpcError` (see `src/shared/types/ipc.ts`), which carries an i18n error code.
 */
import type { AppInfo, Settings } from './types/settings'

/** Invoke channel names. */
export const IPC = {
  app: {
    getInfo: 'app:getInfo'
  },
  settings: {
    get: 'settings:get',
    set: 'settings:set'
  }
} as const

/** Event channel names (main → renderer). */
export const IPC_EVENTS = {
  settings: {
    changed: 'settings:changed'
  }
} as const

export interface InvokeContract {
  [IPC.app.getInfo]: { request: void; response: AppInfo }
  [IPC.settings.get]: { request: void; response: Settings }
  /** Merges the patch into the current settings; returns the merged, validated result. */
  [IPC.settings.set]: { request: Partial<Settings>; response: Settings }
}

export interface EventContract {
  /** Broadcast to every window after the settings change. */
  [IPC_EVENTS.settings.changed]: Settings
}

export type InvokeChannel = keyof InvokeContract
export type InvokeRequest<C extends InvokeChannel> = InvokeContract[C]['request']
export type InvokeResponse<C extends InvokeChannel> = InvokeContract[C]['response']

export type EventChannel = keyof EventContract
export type EventPayload<E extends EventChannel> = EventContract[E]

/** Removes a listener registered with an `on…` method. */
export type Unsubscribe = () => void

/** The API exposed by the preload as `window.api`. */
export interface MongroveApi {
  app: {
    getInfo(): Promise<AppInfo>
  }
  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
    onChanged(callback: (settings: Settings) => void): Unsubscribe
  }
}
