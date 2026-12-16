import { IPC } from '@shared/ipc-contract'
import {
  MAX_HISTORY_ID_LENGTH,
  MAX_HISTORY_LIMIT,
  MAX_HISTORY_NOTE_LENGTH,
  type ImportHistoryRequest,
  type NewHistoryEntry,
  type RemoveHistoryEntriesRequest,
  type UpdateHistoryEntryRequest
} from '@shared/types/history'
import type { HistoryService } from '../services/history/history-service'
import { sanitizeNewHistoryEntry } from '../services/history/history-validation'
import { invalidRequest } from './errors'
import { requireName } from './explorer'
import { noRequest, plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

/** At most this many ids in one `history:remove`. */
export const MAX_REMOVE_IDS = MAX_HISTORY_LIMIT

export function validateNewHistoryEntry(raw: unknown): NewHistoryEntry {
  const entry = sanitizeNewHistoryEntry(plainObjectRequest(raw))
  if (entry === null) throw invalidRequest('Invalid history entry')
  return entry
}

function optionalNullableString(
  request: Record<string, unknown>,
  field: string,
  max: number
): string | null | undefined {
  const value = request[field]
  if (value === undefined || value === null) return value
  if (typeof value !== 'string' || value.length > max) {
    throw invalidRequest(`${field} must be a string of at most ${max} characters or null`)
  }
  return value
}

export function validateUpdateHistoryRequest(raw: unknown): UpdateHistoryEntryRequest {
  const request = plainObjectRequest(raw)
  const result: UpdateHistoryEntryRequest = {
    id: requireName(request, 'id', MAX_HISTORY_ID_LENGTH)
  }
  const note = optionalNullableString(request, 'note', MAX_HISTORY_NOTE_LENGTH)
  const savedQueryId = optionalNullableString(request, 'savedQueryId', MAX_HISTORY_ID_LENGTH)
  if (note !== undefined) result.note = note
  if (savedQueryId !== undefined) result.savedQueryId = savedQueryId === '' ? null : savedQueryId
  return result
}

export function validateRemoveHistoryRequest(raw: unknown): RemoveHistoryEntriesRequest {
  const ids = plainObjectRequest(raw)['ids']
  if (!Array.isArray(ids) || ids.length > MAX_REMOVE_IDS) {
    throw invalidRequest(`ids must be an array of at most ${MAX_REMOVE_IDS} ids`)
  }
  return {
    ids: (ids as unknown[]).map((id) => {
      if (typeof id !== 'string' || id === '' || id.length > MAX_HISTORY_ID_LENGTH) {
        throw invalidRequest('ids must be non-empty strings')
      }
      return id
    })
  }
}

export function validateImportHistoryRequest(raw: unknown): ImportHistoryRequest {
  const entries = plainObjectRequest(raw)['entries']
  if (!Array.isArray(entries) || entries.length > MAX_HISTORY_LIMIT) {
    throw invalidRequest(`entries must be an array of at most ${MAX_HISTORY_LIMIT} entries`)
  }
  // Each entry is validated by the service; invalid ones are counted as skipped.
  return { entries: entries as unknown[] }
}

/** Finds the history of the caller: the app's one, or the signed-in user's (server mode). */
export type HistoryResolver = (event: InvokeEventLike) => HistoryService | Promise<HistoryService>

export function registerHistoryIpc(registrar: IpcRegistrar, resolve: HistoryResolver): void {
  registrar.handle(
    IPC.history.list,
    async (_request, event) => (await resolve(event)).list(),
    noRequest
  )
  registrar.handle(
    IPC.history.add,
    async (entry, event) => (await resolve(event)).add(entry),
    validateNewHistoryEntry
  )
  registrar.handle(
    IPC.history.update,
    async (request, event) => {
      const updated = (await resolve(event)).update(request)
      if (updated === null) throw invalidRequest('Unknown history entry')
      return updated
    },
    validateUpdateHistoryRequest
  )
  registrar.handle(
    IPC.history.remove,
    async ({ ids }, event) => {
      ;(await resolve(event)).remove(ids)
    },
    validateRemoveHistoryRequest
  )
  registrar.handle(
    IPC.history.clear,
    async (_request, event) => {
      ;(await resolve(event)).clear()
    },
    noRequest
  )
  registrar.handle(
    IPC.history.import,
    async ({ entries }, event) => (await resolve(event)).import(entries),
    validateImportHistoryRequest
  )
}
