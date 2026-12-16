/**
 * Field samples per connection + database + collection (features/field-autocompletion.md).
 * Loaded on demand (first focus of a query field), kept until refreshed, dropped when the
 * connection closes or reconnects.
 */
import { useCallback } from 'react'
import { create } from 'zustand'
import type { CollectionRef } from '@shared/types/explorer'
import type { SchemaSample } from '@shared/types/schema-sample'
import { useConnectionsStore } from '../connections/store'

export type SchemaEntry =
  | { status: 'loading'; sample: SchemaSample | null }
  | { status: 'ready'; sample: SchemaSample }
  | { status: 'error'; sample: null }

interface SchemaCacheState {
  entries: Record<string, SchemaEntry>
}

export const useSchemaCache = create<SchemaCacheState>()(() => ({ entries: {} }))

export function schemaKey(ref: CollectionRef): string {
  return JSON.stringify([ref.connectionId, ref.database, ref.collection])
}

/** Bumped on every load and invalidation, so a stale response is ignored. */
const generations = new Map<string, number>()

function setEntry(key: string, entry: SchemaEntry | null): void {
  useSchemaCache.setState((state) => {
    const entries = { ...state.entries }
    if (entry) entries[key] = entry
    else delete entries[key]
    return { entries }
  })
}

let watchingConnections = false

/** Drops the samples of a connection when it is no longer connected. */
function watchConnections(): void {
  if (watchingConnections) return
  watchingConnections = true
  useConnectionsStore.subscribe((state, previous) => {
    if (state.statuses === previous.statuses) return
    for (const [id, status] of Object.entries(state.statuses)) {
      if (status.state !== 'connected' && previous.statuses[id]?.state === 'connected') {
        invalidateConnection(id)
      }
    }
  })
}

/** Forgets every sample of a connection. */
export function invalidateConnection(connectionId: string): void {
  const entries = useSchemaCache.getState().entries
  for (const key of Object.keys(entries)) {
    const [id] = JSON.parse(key) as [string]
    if (id !== connectionId) continue
    generations.set(key, (generations.get(key) ?? 0) + 1)
    setEntry(key, null)
  }
}

/**
 * Loads the sample of a collection unless it is cached (or loading); `force` reloads it.
 * Never rejects: a failure is stored as an `error` entry.
 */
export async function loadSchemaSample(
  ref: CollectionRef,
  options: { force?: boolean } = {}
): Promise<void> {
  watchConnections()
  const key = schemaKey(ref)
  const current = useSchemaCache.getState().entries[key]
  if (current && !options.force && current.status !== 'error') return
  if (current?.status === 'loading') return
  const generation = (generations.get(key) ?? 0) + 1
  generations.set(key, generation)
  setEntry(key, { status: 'loading', sample: current?.sample ?? null })
  try {
    const sample = await window.api.schema.sample(ref)
    if (generations.get(key) === generation) setEntry(key, { status: 'ready', sample })
  } catch {
    if (generations.get(key) === generation) setEntry(key, { status: 'error', sample: null })
  }
}

export interface SchemaSampleHandle {
  entry: SchemaEntry | undefined
  /** Loads the sample if needed (`force`: again). */
  load: (force?: boolean) => void
}

/** The cached sample of a collection (null ref: none). */
export function useSchemaSample(ref: CollectionRef | null): SchemaSampleHandle {
  const key = ref ? schemaKey(ref) : null
  const entry = useSchemaCache((state) => (key ? state.entries[key] : undefined))
  const connectionId = ref?.connectionId
  const database = ref?.database
  const collection = ref?.collection
  const load = useCallback(
    (force = false) => {
      if (connectionId === undefined || database === undefined || collection === undefined) return
      void loadSchemaSample({ connectionId, database, collection }, { force })
    },
    [connectionId, database, collection]
  )
  return { entry, load }
}
