/**
 * Ways into the SmartShell (features/smartshell.md, "Opening"): the tree, "Open query in…"
 * of the query tab and the aggregation editor, the command palette and the top bar.
 */
import { buildAggregateShellCode } from '@shared/aggregation/shell-code'
import type { ParsedAggregationOptions } from '@shared/aggregation/options'
import type { DatabaseRef } from '@shared/ipc-contract'
import { buildFindShellCode } from '@shared/query/shell-code'
import { quoteShellString } from '@shared/query/shell-format'
import type { PipelineStageText } from '@shared/types/aggregation'
import type { CollectionRef } from '@shared/types/explorer'
import type { QueryText } from '@shared/types/query'
import { useTabsStore } from '../tabs/store'

/** The database a shell opened on a whole connection starts on (as in mongosh). */
export const DEFAULT_SHELL_DATABASE = 'test'

/** The code a shell opened on a collection starts with. */
export function collectionShellCode(collection: string): string {
  return `db.getCollection(${quoteShellString(collection)}).find({})`
}

/** Opens a new SmartShell tab; returns its id. */
export function openShell(ref: DatabaseRef, text = ''): string {
  return useTabsStore.getState().openShellTab(ref, { text })
}

/** "Open SmartShell here" on a collection: the editor holds a find on it. */
export function openShellOnCollection(ref: CollectionRef): string {
  return openShell(
    { connectionId: ref.connectionId, database: ref.database },
    collectionShellCode(ref.collection)
  )
}

/** "Open query in… → SmartShell" of the query tab: the query as mongosh code. */
export function openQueryInShell(target: CollectionRef, query: QueryText): string {
  return openShell(
    { connectionId: target.connectionId, database: target.database },
    buildFindShellCode(target, query)
  )
}

/** "Open in… → SmartShell" of the aggregation editor: the pipeline as mongosh code. */
export function openPipelineInShell(
  target: CollectionRef,
  stages: readonly PipelineStageText[],
  options?: ParsedAggregationOptions
): string {
  return openShell(
    { connectionId: target.connectionId, database: target.database },
    buildAggregateShellCode(target, stages, options)
  )
}
