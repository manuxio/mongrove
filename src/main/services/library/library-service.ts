import { randomUUID } from 'node:crypto'
import type { AggregationOptionsText } from '@shared/types/aggregation'
import {
  MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH,
  MAX_SAVED_PIPELINE_STAGES,
  MAX_SAVED_STAGE_BODY_LENGTH,
  MAX_SAVED_QUERIES,
  MAX_SAVED_QUERY_NAME_LENGTH,
  MAX_SAVED_SCRIPT_DESCRIPTION_LENGTH,
  SAVED_QUERY_SCOPES,
  SAVED_SCRIPT_SCOPES,
  type DefaultQuery,
  type Library,
  type SavePipelineRequest,
  type SavedPipeline,
  type SavedPipelineStage,
  type SaveQueryRequest,
  type SaveScriptRequest,
  type SavedQuery,
  type SavedQueryScope,
  type SavedScript,
  type SavedScriptScope,
  type SetDefaultQueryRequest
} from '@shared/types/library'
import { MAX_SHELL_CODE_LENGTH } from '@shared/types/shell'
import {
  documentStoreOf,
  type DocumentLocation,
  type DocumentStore
} from '../../storage/json-store'
import { isValidTimestamp, sanitizeQueryText } from '../history/history-validation'
import { isPlainObject } from '../settings/settings-validation'

export const LIBRARY_FILE = 'saved-queries.json'
const FILE_VERSION = 1
const MAX_NAME_LENGTH = 1024

export type LibraryListener = (library: Library) => void

export interface LibraryServiceOptions {
  now?: () => Date
  newId?: () => string
}

function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME_LENGTH
}

function sanitizeSavedQuery(raw: unknown): SavedQuery | null {
  if (!isPlainObject(raw)) return null
  const { id, name, scope, database, collection, createdAt, updatedAt } = raw
  if (typeof id !== 'string' || id === '' || id.length > 128) return null
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_SAVED_QUERY_NAME_LENGTH)
    return null
  if (!(SAVED_QUERY_SCOPES as readonly unknown[]).includes(scope)) return null
  if (raw['type'] !== 'find') return null
  const query = sanitizeQueryText(raw['query'])
  if (query === null || !isValidTimestamp(createdAt) || !isValidTimestamp(updatedAt)) return null
  if (scope === 'collection' && !(isName(database) && isName(collection))) return null
  return {
    id,
    name,
    scope: scope as SavedQueryScope,
    database: scope === 'collection' ? (database as string) : null,
    collection: scope === 'collection' ? (collection as string) : null,
    type: 'find',
    query,
    createdAt,
    updatedAt
  }
}

/** A stage of a saved pipeline, or null when it is not valid. */
export function sanitizePipelineStage(raw: unknown): SavedPipelineStage | null {
  if (!isPlainObject(raw)) return null
  const { operator, body, enabled, name } = raw
  if (typeof operator !== 'string' || !/^\$[A-Za-z][A-Za-z0-9]*$/.test(operator)) return null
  if (operator.length > 64) return null
  if (typeof body !== 'string' || body.length > MAX_SAVED_STAGE_BODY_LENGTH) return null
  if (typeof enabled !== 'boolean') return null
  if (typeof name !== 'string' || name.length > MAX_SAVED_QUERY_NAME_LENGTH) return null
  return { operator, body, enabled, name }
}

/** The stages of a saved pipeline, or null when any is invalid. */
export function sanitizePipelineStages(raw: unknown): SavedPipelineStage[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_SAVED_PIPELINE_STAGES) return null
  const stages: SavedPipelineStage[] = []
  for (const item of raw as unknown[]) {
    const stage = sanitizePipelineStage(item)
    if (!stage) return null
    stages.push(stage)
  }
  return stages
}

/** The description of a saved pipeline, or null when it is not valid. */
export function sanitizePipelineDescription(raw: unknown): string | null {
  return typeof raw === 'string' && raw.length <= MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH ? raw : null
}

const isOptionText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_SAVED_STAGE_BODY_LENGTH

/**
 * The aggregate options of a saved pipeline, as typed in the Options panel, or null when they
 * are not valid. Only the shape is checked: the document fields are parsed when run.
 */
export function sanitizeAggregationOptions(raw: unknown): AggregationOptionsText | null {
  if (!isPlainObject(raw)) return null
  const { allowDiskUse, collation, hint, bypassDocumentValidation } = raw
  const letText = raw['let']
  if (typeof allowDiskUse !== 'boolean' || typeof bypassDocumentValidation !== 'boolean') {
    return null
  }
  if (!isOptionText(collation) || !isOptionText(hint) || !isOptionText(letText)) return null
  return { allowDiskUse, collation, hint, let: letText, bypassDocumentValidation }
}

function sanitizeSavedPipeline(raw: unknown): SavedPipeline | null {
  if (!isPlainObject(raw)) return null
  const { id, name, scope, database, collection, createdAt, updatedAt } = raw
  if (typeof id !== 'string' || id === '' || id.length > 128) return null
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_SAVED_QUERY_NAME_LENGTH)
    return null
  if (!(SAVED_QUERY_SCOPES as readonly unknown[]).includes(scope)) return null
  const stages = sanitizePipelineStages(raw['stages'])
  if (stages === null || !isValidTimestamp(createdAt) || !isValidTimestamp(updatedAt)) return null
  if (scope === 'collection' && !(isName(database) && isName(collection))) return null
  // Both fields came later: missing (older files) or damaged values fall back to none.
  const description = sanitizePipelineDescription(raw['description']) ?? ''
  const options = sanitizeAggregationOptions(raw['options'])
  const pipeline: SavedPipeline = {
    id,
    name,
    scope: scope as SavedQueryScope,
    database: scope === 'collection' ? (database as string) : null,
    collection: scope === 'collection' ? (collection as string) : null,
    description,
    stages,
    createdAt,
    updatedAt
  }
  if (options) pipeline.options = options
  return pipeline
}

/** The description of a saved script, or null when it is not valid. */
export function sanitizeScriptDescription(raw: unknown): string | null {
  return typeof raw === 'string' && raw.length <= MAX_SAVED_SCRIPT_DESCRIPTION_LENGTH ? raw : null
}

/** The code of a saved script (the SmartShell's script limit), or null when it is not valid. */
export function sanitizeScriptCode(raw: unknown): string | null {
  return typeof raw === 'string' && raw.length <= MAX_SHELL_CODE_LENGTH ? raw : null
}

function sanitizeSavedScript(raw: unknown): SavedScript | null {
  if (!isPlainObject(raw)) return null
  const { id, name, scope, connectionId, createdAt, updatedAt } = raw
  if (typeof id !== 'string' || id === '' || id.length > 128) return null
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_SAVED_QUERY_NAME_LENGTH)
    return null
  if (!(SAVED_SCRIPT_SCOPES as readonly unknown[]).includes(scope)) return null
  if (scope === 'connection' && !isName(connectionId)) return null
  const code = sanitizeScriptCode(raw['code'])
  if (code === null || !isValidTimestamp(createdAt) || !isValidTimestamp(updatedAt)) return null
  return {
    id,
    name,
    scope: scope as SavedScriptScope,
    connectionId: scope === 'connection' ? (connectionId as string) : null,
    description: sanitizeScriptDescription(raw['description']) ?? '',
    code,
    createdAt,
    updatedAt
  }
}

function sanitizeDefault(raw: unknown): DefaultQuery | null {
  if (!isPlainObject(raw)) return null
  const { database, collection, updatedAt } = raw
  const query = sanitizeQueryText(raw['query'])
  if (!isName(database) || !isName(collection) || query === null) return null
  if (!isValidTimestamp(updatedAt)) return null
  return { database, collection, query, updatedAt }
}

const sameCollection = (
  a: { database: string | null; collection: string | null },
  b: { database: string | null; collection: string | null }
): boolean => a.database === b.database && a.collection === b.collection

/**
 * Saved queries and per-collection default queries (features/saved-queries.md), persisted in
 * `<dir>/saved-queries.json` and shared by every window (server mode: one per user).
 */
export class LibraryService {
  private readonly store: DocumentStore
  private queries: SavedQuery[] = []
  private defaults: DefaultQuery[] = []
  private pipelines: SavedPipeline[] = []
  private scripts: SavedScript[] = []
  private readonly listeners = new Set<LibraryListener>()
  private writing: Promise<void> | null = null
  private dirty = false
  private readonly now: () => Date
  private readonly newId: () => string

  constructor(dir: DocumentLocation, options: LibraryServiceOptions = {}) {
    this.store = documentStoreOf(dir)
    this.now = options.now ?? (() => new Date())
    this.newId = options.newId ?? randomUUID
  }

  async load(): Promise<void> {
    const raw = await this.store.read(LIBRARY_FILE, null)
    const queries = isPlainObject(raw) && Array.isArray(raw['queries']) ? raw['queries'] : []
    const defaults = isPlainObject(raw) && Array.isArray(raw['defaults']) ? raw['defaults'] : []
    const pipelines = isPlainObject(raw) && Array.isArray(raw['pipelines']) ? raw['pipelines'] : []
    // Scripts came later: older files have none.
    const scripts = isPlainObject(raw) && Array.isArray(raw['scripts']) ? raw['scripts'] : []
    const ids = new Set<string>()
    this.queries = []
    for (const item of queries as unknown[]) {
      const query = sanitizeSavedQuery(item)
      if (query === null || ids.has(query.id)) continue
      ids.add(query.id)
      this.queries.push(query)
    }
    this.defaults = []
    for (const item of defaults as unknown[]) {
      const value = sanitizeDefault(item)
      if (value && !this.defaults.some((d) => sameCollection(d, value))) this.defaults.push(value)
    }
    this.pipelines = []
    for (const item of pipelines as unknown[]) {
      const pipeline = sanitizeSavedPipeline(item)
      if (pipeline === null || ids.has(pipeline.id)) continue
      ids.add(pipeline.id)
      this.pipelines.push(pipeline)
    }
    this.scripts = []
    for (const item of scripts as unknown[]) {
      const script = sanitizeSavedScript(item)
      if (script === null || ids.has(script.id)) continue
      ids.add(script.id)
      this.scripts.push(script)
    }
  }

  get(): Library {
    return structuredClone({
      queries: this.queries,
      defaults: this.defaults,
      pipelines: this.pipelines,
      scripts: this.scripts
    })
  }

  /** Creates, updates (by id) or replaces (same name and scope) a saved query. */
  save(request: SaveQueryRequest): SavedQuery | null {
    const at = this.now().toISOString()
    const name = request.name.trim()
    const database = request.scope === 'collection' ? request.database : null
    const collection = request.scope === 'collection' ? request.collection : null
    const existing =
      request.id !== undefined
        ? this.queries.find((q) => q.id === request.id)
        : this.queries.find(
            (q) =>
              q.scope === request.scope &&
              q.name === name &&
              sameCollection(q, { database, collection })
          )
    if (request.id !== undefined && !existing) return null
    const saved: SavedQuery = {
      id: existing?.id ?? this.newId(),
      name,
      scope: request.scope,
      database,
      collection,
      type: 'find',
      query: { ...request.query },
      createdAt: existing?.createdAt ?? at,
      updatedAt: at
    }
    if (existing) {
      this.queries = this.queries.map((q) => (q.id === saved.id ? saved : q))
    } else {
      if (this.queries.length >= MAX_SAVED_QUERIES) return null
      this.queries = [...this.queries, saved]
    }
    this.changed()
    return structuredClone(saved)
  }

  /**
   * Creates, updates (by id) or replaces (same name and scope) a saved aggregation pipeline
   * (features/aggregation-editor.md).
   */
  savePipeline(request: SavePipelineRequest): SavedPipeline | null {
    const at = this.now().toISOString()
    const name = request.name.trim()
    const database = request.scope === 'collection' ? request.database : null
    const collection = request.scope === 'collection' ? request.collection : null
    const existing =
      request.id !== undefined
        ? this.pipelines.find((p) => p.id === request.id)
        : this.pipelines.find(
            (p) =>
              p.scope === request.scope &&
              p.name === name &&
              sameCollection(p, { database, collection })
          )
    if (request.id !== undefined && !existing) return null
    const saved: SavedPipeline = {
      id: existing?.id ?? this.newId(),
      name,
      scope: request.scope,
      database,
      collection,
      description: request.description ?? existing?.description ?? '',
      stages: request.stages.map((stage) => ({ ...stage })),
      createdAt: existing?.createdAt ?? at,
      updatedAt: at
    }
    if (request.options) saved.options = { ...request.options }
    if (existing) {
      this.pipelines = this.pipelines.map((p) => (p.id === saved.id ? saved : p))
    } else {
      if (this.pipelines.length >= MAX_SAVED_QUERIES) return null
      this.pipelines = [...this.pipelines, saved]
    }
    this.changed()
    return structuredClone(saved)
  }

  /**
   * Creates, updates (by id) or replaces (same name, scope and connection) a saved SmartShell
   * script (features/smartshell.md, "Saved scripts").
   */
  saveScript(request: SaveScriptRequest): SavedScript | null {
    const at = this.now().toISOString()
    const name = request.name.trim()
    const connectionId = request.scope === 'connection' ? request.connectionId : null
    const existing =
      request.id !== undefined
        ? this.scripts.find((s) => s.id === request.id)
        : this.scripts.find(
            (s) => s.scope === request.scope && s.name === name && s.connectionId === connectionId
          )
    if (request.id !== undefined && !existing) return null
    const saved: SavedScript = {
      id: existing?.id ?? this.newId(),
      name,
      scope: request.scope,
      connectionId,
      description: request.description ?? existing?.description ?? '',
      code: request.code,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at
    }
    if (existing) {
      this.scripts = this.scripts.map((s) => (s.id === saved.id ? saved : s))
    } else {
      if (this.scripts.length >= MAX_SAVED_QUERIES) return null
      this.scripts = [...this.scripts, saved]
    }
    this.changed()
    return structuredClone(saved)
  }

  /** Deletes a saved query, pipeline or script. Returns false for an unknown id. */
  delete(id: string): boolean {
    const kept = this.queries.filter((q) => q.id !== id)
    const keptPipelines = this.pipelines.filter((p) => p.id !== id)
    const keptScripts = this.scripts.filter((s) => s.id !== id)
    if (
      kept.length === this.queries.length &&
      keptPipelines.length === this.pipelines.length &&
      keptScripts.length === this.scripts.length
    ) {
      return false
    }
    this.queries = kept
    this.pipelines = keptPipelines
    this.scripts = keptScripts
    this.changed()
    return true
  }

  setDefault(request: SetDefaultQueryRequest): void {
    const others = this.defaults.filter((d) => !sameCollection(d, request))
    this.defaults =
      request.query === null
        ? others
        : [
            ...others,
            {
              database: request.database,
              collection: request.collection,
              query: { ...request.query },
              updatedAt: this.now().toISOString()
            }
          ]
    this.changed()
  }

  onChange(listener: LibraryListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async flush(): Promise<void> {
    while (this.writing) await this.writing
  }

  private changed(): void {
    this.dirty = true
    if (!this.writing) this.writing = this.drain()
    const library = this.get()
    for (const listener of [...this.listeners]) {
      try {
        listener(library)
      } catch (error) {
        console.error('[library] change listener failed', error)
      }
    }
  }

  private async drain(): Promise<void> {
    try {
      while (this.dirty) {
        this.dirty = false
        await this.store.write(LIBRARY_FILE, {
          version: FILE_VERSION,
          queries: this.queries,
          defaults: this.defaults,
          pipelines: this.pipelines,
          scripts: this.scripts
        })
      }
    } catch (error) {
      console.error('[library] write failed', error)
    } finally {
      this.writing = null
    }
  }
}
