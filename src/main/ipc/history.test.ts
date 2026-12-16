import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC, IPC_EVENTS, type InvokeChannel } from '@shared/ipc-contract'
import type { NewHistoryEntry } from '@shared/types/history'
import {
  MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH,
  MAX_SAVED_STAGE_BODY_LENGTH
} from '@shared/types/library'
import type { CurrentUser } from '@shared/types/auth'
import { UserDataRegistry } from '../../server/users/user-data'
import { registerServerHistoryLibraryIpc } from '../../server/ipc/history-library-ipc'
import { HistoryService } from '../services/history/history-service'
import { LibraryService } from '../services/library/library-service'
import { SettingsService } from '../services/settings/settings-service'
import { IpcRequestError } from './errors'
import type { InvokeEventLike, IpcRegistrar } from './handler'
import {
  validateImportHistoryRequest,
  validateNewHistoryEntry,
  validateRemoveHistoryRequest,
  validateUpdateHistoryRequest
} from './history'
import { registerHistoryLibraryIpc } from './history-library'
import {
  validateSavePipelineRequest,
  validateSaveQueryRequest,
  validateSetDefaultQueryRequest
} from './library'

const query = { filter: '{}', projection: '', sort: '', skip: 0, limit: 0 }

const entry: NewHistoryEntry = {
  type: 'find',
  connectionId: 'c1',
  connectionName: 'Local',
  environment: 'production',
  database: 'shop',
  collection: 'orders',
  query,
  text: null,
  durationMs: 5,
  resultCount: 1,
  hasMore: false,
  outcome: 'success',
  error: null
}

/** Registrar that calls handlers directly (validation included), like the real ones. */
function fakeRegistrar(): {
  registrar: IpcRegistrar
  call: (channel: InvokeChannel, request?: unknown, event?: InvokeEventLike) => Promise<unknown>
} {
  const handlers = new Map<string, (raw: unknown, event: InvokeEventLike) => unknown>()
  return {
    registrar: {
      handle(channel, handler, validate) {
        handlers.set(channel, (raw, event) => handler(validate(raw), event))
      }
    },
    async call(channel, request, event = { senderFrame: null }) {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`No handler for ${channel}`)
      return await handler(request, event)
    }
  }
}

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-history-ipc-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('history and library validators', () => {
  it('reject invalid requests with IpcRequestError', () => {
    expect(() => validateNewHistoryEntry({ ...entry, type: 'nope' })).toThrow(IpcRequestError)
    expect(() => validateNewHistoryEntry([])).toThrow(IpcRequestError)
    expect(() => validateUpdateHistoryRequest({ id: '' })).toThrow(IpcRequestError)
    expect(() => validateUpdateHistoryRequest({ id: 'a', note: 3 })).toThrow(IpcRequestError)
    expect(() => validateRemoveHistoryRequest({ ids: [1] })).toThrow(IpcRequestError)
    expect(() => validateImportHistoryRequest({ entries: 'x' })).toThrow(IpcRequestError)
    expect(() =>
      validateSaveQueryRequest({
        name: ' ',
        scope: 'global',
        database: null,
        collection: null,
        query
      })
    ).toThrow(IpcRequestError)
    expect(() =>
      validateSaveQueryRequest({ name: 'A', scope: 'collection', database: null, query })
    ).toThrow(IpcRequestError)
    expect(() =>
      validateSetDefaultQueryRequest({ database: 'd', collection: 'c', query: { filter: 1 } })
    ).toThrow(IpcRequestError)
  })

  it('accept valid requests', () => {
    expect(validateNewHistoryEntry(entry)).toEqual(entry)
    expect(validateUpdateHistoryRequest({ id: 'a', note: null, savedQueryId: '' })).toEqual({
      id: 'a',
      note: null,
      savedQueryId: null
    })
    expect(validateRemoveHistoryRequest({ ids: ['a'] })).toEqual({ ids: ['a'] })
    expect(
      validateSaveQueryRequest({
        name: 'A',
        scope: 'global',
        database: 'x',
        collection: 'y',
        query
      })
    ).toEqual({ name: 'A', scope: 'global', database: null, collection: null, query })
    expect(validateSetDefaultQueryRequest({ database: 'd', collection: 'c', query: null })).toEqual(
      {
        database: 'd',
        collection: 'c',
        query: null
      }
    )
  })
})

describe('validateSavePipelineRequest', () => {
  const base = {
    name: 'P',
    scope: 'global',
    database: null,
    collection: null,
    stages: [{ operator: '$match', body: '{}', enabled: true, name: '' }]
  }
  const options = {
    allowDiskUse: true,
    collation: '',
    hint: '{ a: 1 }',
    let: '',
    bypassDocumentValidation: false
  }

  it('accepts a pipeline with or without description and options', () => {
    expect(validateSavePipelineRequest(base)).toEqual(base)
    expect(
      validateSavePipelineRequest({ ...base, id: 'p1', description: 'Notes', options })
    ).toEqual({ ...base, id: 'p1', description: 'Notes', options })
  })

  it('rejects an invalid description or options', () => {
    const invalid = [
      { description: 3 },
      { description: 'x'.repeat(MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH + 1) },
      { options: null },
      { options: { ...options, allowDiskUse: 'yes' } },
      { options: { ...options, let: undefined } },
      { options: { ...options, collation: 'x'.repeat(MAX_SAVED_STAGE_BODY_LENGTH + 1) } }
    ]
    for (const extra of invalid) {
      expect(() => validateSavePipelineRequest({ ...base, ...extra })).toThrow(IpcRequestError)
    }
  })
})

describe('registerHistoryLibraryIpc (desktop)', () => {
  it('records, broadcasts, unlinks stars of deleted saved queries and follows the limit', async () => {
    const settings = new SettingsService(dir)
    await settings.load()
    const history = new HistoryService(dir, { limit: () => settings.get().query.historyLimit })
    const library = new LibraryService(dir)
    await Promise.all([history.load(), library.load()])
    const broadcast = vi.fn()
    const { registrar, call } = fakeRegistrar()
    const dispose = registerHistoryLibraryIpc(registrar, { history, library, settings, broadcast })

    const added = (await call(IPC.history.add, entry)) as { id: string }
    expect(broadcast).toHaveBeenCalledWith(IPC_EVENTS.history.changed, {
      kind: 'added',
      entry: expect.objectContaining({ id: added.id }) as unknown
    })
    const saved = (await call(IPC.library.save, {
      name: 'All',
      scope: 'collection',
      database: 'shop',
      collection: 'orders',
      query
    })) as { id: string }
    expect(broadcast).toHaveBeenCalledWith(
      IPC_EVENTS.library.changed,
      expect.objectContaining({ queries: [expect.objectContaining({ id: saved.id })] })
    )
    await call(IPC.history.update, { id: added.id, savedQueryId: saved.id })
    await call(IPC.library.delete, { id: saved.id })
    expect(history.get(added.id)?.savedQueryId).toBeNull()
    await expect(call(IPC.history.update, { id: 'missing', note: 'x' })).rejects.toThrow(
      IpcRequestError
    )

    for (let i = 0; i < 120; i++) await call(IPC.history.add, entry)
    expect(((await call(IPC.history.list)) as unknown[]).length).toBe(121)
    await settings.set({ query: { historyLimit: 100 } })
    expect(((await call(IPC.history.list)) as unknown[]).length).toBe(100)

    await call(IPC.history.clear)
    expect(await call(IPC.history.list)).toEqual([])
    dispose()
    await Promise.all([history.flush(), library.flush()])
  })
})

describe('registerServerHistoryLibraryIpc (server mode)', () => {
  const alice: CurrentUser = { sub: 'alice', name: 'Alice', isAdmin: false }
  const bob: CurrentUser = { sub: 'bob', name: 'Bob', isAdmin: false }
  const as = (user: CurrentUser): InvokeEventLike => ({
    senderFrame: null,
    user: { user, sessionId: `s-${user.sub}`, socketId: 1 }
  })

  it('keeps one history and library per user and sends changes to that user only', async () => {
    const users = new UserDataRegistry(dir)
    const hub = { sendToUser: vi.fn() }
    const { registrar, call } = fakeRegistrar()
    registerServerHistoryLibraryIpc(registrar, { users, hub })

    await call(IPC.history.add, entry, as(alice))
    await call(IPC.library.setDefault, { database: 'shop', collection: 'orders', query }, as(alice))
    expect(await call(IPC.history.list, undefined, as(bob))).toEqual([])
    expect(await call(IPC.library.get, undefined, as(bob))).toEqual({
      queries: [],
      defaults: [],
      pipelines: [],
      scripts: []
    })
    expect(((await call(IPC.history.list, undefined, as(alice))) as unknown[]).length).toBe(1)
    expect(hub.sendToUser).toHaveBeenCalledWith(
      'alice',
      IPC_EVENTS.history.changed,
      expect.objectContaining({ kind: 'added' })
    )
    expect(hub.sendToUser).toHaveBeenCalledWith(
      'alice',
      IPC_EVENTS.library.changed,
      expect.objectContaining({ defaults: [expect.objectContaining({ collection: 'orders' })] })
    )
    expect(hub.sendToUser.mock.calls.every(([sub]) => sub === 'alice')).toBe(true)
    await expect(call(IPC.history.list)).rejects.toThrow()
    await users.flush()
  })
})
