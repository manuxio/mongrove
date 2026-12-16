import { IPC } from '@shared/ipc-contract'
import {
  MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH,
  MAX_SAVED_QUERY_NAME_LENGTH,
  MAX_SAVED_SCRIPT_DESCRIPTION_LENGTH,
  SAVED_QUERY_SCOPES,
  SAVED_SCRIPT_SCOPES,
  type DeleteSavedQueryRequest,
  type SavePipelineRequest,
  type SaveQueryRequest,
  type SaveScriptRequest,
  type SavedQueryScope,
  type SavedScriptScope,
  type SetDefaultQueryRequest
} from '@shared/types/library'
import { MAX_HISTORY_ID_LENGTH } from '@shared/types/history'
import { MAX_SHELL_CODE_LENGTH } from '@shared/types/shell'
import type { HistoryService } from '../services/history/history-service'
import { sanitizeQueryText } from '../services/history/history-validation'
import {
  sanitizeAggregationOptions,
  sanitizePipelineDescription,
  sanitizePipelineStages,
  sanitizeScriptCode,
  sanitizeScriptDescription,
  type LibraryService
} from '../services/library/library-service'
import { invalidRequest } from './errors'
import { requireName } from './explorer'
import { noRequest, plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

function requireQuery(raw: unknown): SaveQueryRequest['query'] {
  const query = sanitizeQueryText(raw)
  if (query === null) throw invalidRequest('query must be a valid query')
  return query
}

export function validateSaveQueryRequest(raw: unknown): SaveQueryRequest {
  const request = plainObjectRequest(raw)
  const name = request['name']
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_SAVED_QUERY_NAME_LENGTH) {
    throw invalidRequest(
      `name must be a non-empty string of at most ${MAX_SAVED_QUERY_NAME_LENGTH}`
    )
  }
  const scope = request['scope']
  if (!(SAVED_QUERY_SCOPES as readonly unknown[]).includes(scope)) {
    throw invalidRequest(`scope must be one of ${SAVED_QUERY_SCOPES.join(', ')}`)
  }
  const collectionScope = scope === 'collection'
  const result: SaveQueryRequest = {
    name,
    scope: scope as SavedQueryScope,
    database: collectionScope ? requireName(request, 'database') : null,
    collection: collectionScope ? requireName(request, 'collection') : null,
    query: requireQuery(request['query'])
  }
  if (request['id'] !== undefined) result.id = requireName(request, 'id', MAX_HISTORY_ID_LENGTH)
  return result
}

export function validateSavePipelineRequest(raw: unknown): SavePipelineRequest {
  const request = plainObjectRequest(raw)
  const { query: _query, ...named } = validateSaveQueryRequest({ ...request, query: EMPTY_QUERY })
  const stages = sanitizePipelineStages(request['stages'])
  if (stages === null) throw invalidRequest('stages must be a valid list of stages')
  const result: SavePipelineRequest = { ...named, stages }
  if (request['description'] !== undefined) {
    const description = sanitizePipelineDescription(request['description'])
    if (description === null) {
      throw invalidRequest(
        `description must be a string of at most ${MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH}`
      )
    }
    result.description = description
  }
  if (request['options'] !== undefined) {
    const options = sanitizeAggregationOptions(request['options'])
    if (options === null) throw invalidRequest('options must be valid aggregation options')
    result.options = options
  }
  return result
}

export function validateSaveScriptRequest(raw: unknown): SaveScriptRequest {
  const request = plainObjectRequest(raw)
  const name = request['name']
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_SAVED_QUERY_NAME_LENGTH) {
    throw invalidRequest(
      `name must be a non-empty string of at most ${MAX_SAVED_QUERY_NAME_LENGTH}`
    )
  }
  const scope = request['scope']
  if (!(SAVED_SCRIPT_SCOPES as readonly unknown[]).includes(scope)) {
    throw invalidRequest(`scope must be one of ${SAVED_SCRIPT_SCOPES.join(', ')}`)
  }
  const code = sanitizeScriptCode(request['code'])
  if (code === null) {
    throw invalidRequest(`code must be a string of at most ${MAX_SHELL_CODE_LENGTH}`)
  }
  const result: SaveScriptRequest = {
    name,
    scope: scope as SavedScriptScope,
    connectionId: scope === 'connection' ? requireName(request, 'connectionId') : null,
    code
  }
  if (request['description'] !== undefined) {
    const description = sanitizeScriptDescription(request['description'])
    if (description === null) {
      throw invalidRequest(
        `description must be a string of at most ${MAX_SAVED_SCRIPT_DESCRIPTION_LENGTH}`
      )
    }
    result.description = description
  }
  if (request['id'] !== undefined) result.id = requireName(request, 'id', MAX_HISTORY_ID_LENGTH)
  return result
}

const EMPTY_QUERY = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }

export function validateDeleteSavedQueryRequest(raw: unknown): DeleteSavedQueryRequest {
  return { id: requireName(plainObjectRequest(raw), 'id', MAX_HISTORY_ID_LENGTH) }
}

export function validateSetDefaultQueryRequest(raw: unknown): SetDefaultQueryRequest {
  const request = plainObjectRequest(raw)
  return {
    database: requireName(request, 'database'),
    collection: requireName(request, 'collection'),
    query: request['query'] === null ? null : requireQuery(request['query'])
  }
}

/** The caller's library and history (deleting a saved query turns its history stars off). */
export type LibraryResolver = (
  event: InvokeEventLike
) => Promise<{ library: LibraryService; history: HistoryService }>

export function registerLibraryIpc(registrar: IpcRegistrar, resolve: LibraryResolver): void {
  registrar.handle(
    IPC.library.get,
    async (_request, event) => (await resolve(event)).library.get(),
    noRequest
  )
  registrar.handle(
    IPC.library.save,
    async (request, event) => {
      const saved = (await resolve(event)).library.save(request)
      if (saved === null) throw invalidRequest('Unknown saved query or library full')
      return saved
    },
    validateSaveQueryRequest
  )
  registrar.handle(
    IPC.library.savePipeline,
    async (request, event) => {
      const saved = (await resolve(event)).library.savePipeline(request)
      if (saved === null) throw invalidRequest('Unknown saved pipeline or library full')
      return saved
    },
    validateSavePipelineRequest
  )
  registrar.handle(
    IPC.library.saveScript,
    async (request, event) => {
      const saved = (await resolve(event)).library.saveScript(request)
      if (saved === null) throw invalidRequest('Unknown saved script or library full')
      return saved
    },
    validateSaveScriptRequest
  )
  registrar.handle(
    IPC.library.delete,
    async ({ id }, event) => {
      const { library, history } = await resolve(event)
      if (!library.delete(id)) throw invalidRequest('Unknown saved query')
      history.unlinkSavedQuery(id)
    },
    validateDeleteSavedQueryRequest
  )
  registrar.handle(
    IPC.library.setDefault,
    async (request, event) => {
      ;(await resolve(event)).library.setDefault(request)
    },
    validateSetDefaultQueryRequest
  )
}
