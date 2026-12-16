/**
 * Builds the palette entries from data the window already has (features/command-palette.md):
 * collections of the loaded tree, open tabs and query history. Pure: no React, no IPC.
 */
import type { CollectionRef, DatabaseContents } from '@shared/types/explorer'
import type { HistoryEntry } from '@shared/types/history'
import type { QueryText } from '@shared/types/query'
import { filterText, queryParts } from '../history/history-model'
import type { PaletteItem } from './palette-model'

export interface CommandItem extends PaletteItem {
  kind: 'command'
  /** Shortcut hint (already translated), if the command has one. */
  shortcut?: string
  run: () => void
}

export interface TabItem extends PaletteItem {
  kind: 'tab'
  tabId: string
  /** The tab's connection and database (a SmartShell tab has no collection). */
  ref: { connectionId: string; database: string }
  connectionName: string
  active: boolean
}

export interface CollectionItem extends PaletteItem {
  kind: 'collection'
  ref: CollectionRef
  connectionName: string
}

export interface HistoryItem extends PaletteItem {
  kind: 'history'
  entry: HistoryEntry
  ref: CollectionRef
  query: QueryText
}

export type AnyPaletteItem = CommandItem | TabItem | CollectionItem | HistoryItem

export interface PaletteConnection {
  connectionId: string
  name: string
}

/**
 * Collections (and views) of the databases already loaded in the tree, for the connected
 * connections, in connection order, then database and collection name. System collections
 * are left out. Nothing is fetched: what the tree has not loaded is not listed.
 */
export function collectionItems(
  connections: readonly PaletteConnection[],
  contents: Readonly<Record<string, DatabaseContents>>
): CollectionItem[] {
  const byConnection = new Map<string, { database: string; contents: DatabaseContents }[]>()
  for (const [key, value] of Object.entries(contents)) {
    const [kind, connectionId, database] = JSON.parse(key) as unknown[]
    if (kind !== 'contents' || typeof connectionId !== 'string' || typeof database !== 'string') {
      continue
    }
    const list = byConnection.get(connectionId) ?? []
    list.push({ database, contents: value })
    byConnection.set(connectionId, list)
  }
  const items: CollectionItem[] = []
  for (const connection of connections) {
    const databases = byConnection.get(connection.connectionId) ?? []
    databases.sort((a, b) => a.database.localeCompare(b.database))
    for (const { database, contents: dbContents } of databases) {
      const names = dbContents.collections.map((c) => c.name).sort((a, b) => a.localeCompare(b))
      for (const collection of names) {
        const ref = { connectionId: connection.connectionId, database, collection }
        items.push({
          id: `collection:${JSON.stringify([ref.connectionId, database, collection])}`,
          kind: 'collection',
          label: collection,
          keywords: `${database}.${collection} ${connection.name}`,
          ref,
          connectionName: connection.name
        })
      }
    }
  }
  return items
}

/** A recorded query on one line, as the history panel shows it. */
export function queryLine(query: QueryText): string {
  return [filterText(query), ...queryParts(query).map((p) => `${p.name} ${p.value}`)].join(' ')
}

/**
 * History entries that can be reopened in a query tab (a query on a collection), newest
 * first, without repeating the same query on the same collection. At most `max`.
 */
export function historyItems(entries: readonly HistoryEntry[], max: number): HistoryItem[] {
  const seen = new Set<string>()
  const items: HistoryItem[] = []
  for (const entry of entries) {
    if (items.length >= max) break
    const query = entry.query
    if (!query || entry.database === null || entry.collection === null) continue
    const ref = {
      connectionId: entry.connectionId,
      database: entry.database,
      collection: entry.collection
    }
    const label = queryLine(query)
    const key = JSON.stringify([ref.connectionId, ref.database, ref.collection, label])
    if (seen.has(key)) continue
    seen.add(key)
    items.push({
      id: `history:${entry.id}`,
      kind: 'history',
      label,
      keywords: [`${ref.database}.${ref.collection}`, entry.connectionName, entry.note ?? '']
        .join(' ')
        .trim(),
      entry,
      ref,
      query
    })
  }
  return items
}
