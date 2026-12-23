/**
 * Loads a page group by group (features/progressive-results.md), for the query and the
 * aggregation tabs.
 */
import { fromIpc } from '@shared/bson-serialize'
import type { FindResponse } from '@shared/types/query'
import { BYTES_PER_MB, DEFAULT_QUERY_SETTINGS, type Settings } from '@shared/types/settings'

/** What a result says about how much of its page is loaded. */
export interface LoadedPart {
  /** The page has more documents than the loaded ones. */
  partial?: boolean
  /** BSON size of the loaded documents. */
  bytes?: number
  /** The operation still adding documents to it. */
  loadingBy?: string
  /** It only adds documents to the result shown before: the view is kept. */
  appended?: boolean
}

export interface PageSoFar extends LoadedPart {
  documents: unknown[]
  firstIndex: number
  hasMore: boolean
  durationMs: number
}

/** The chosen download step (its default until the settings are loaded). */
export function downloadStepMb({ settings }: { settings: Settings | undefined }): number {
  return settings?.query.downloadStepMb ?? DEFAULT_QUERY_SETTINGS.downloadStepMb
}

/**
 * The size a read may reach before asking: one step, or, when a page is read again, as many
 * steps as the user already agreed to for it.
 */
export function readBudget(stepMb: number, alreadyLoaded = 0): number {
  const step = stepMb * BYTES_PER_MB
  return Math.max(1, Math.ceil(alreadyLoaded / step)) * step
}

/**
 * Pulls the groups of a page. `apply` receives everything loaded so far after each group
 * (`last` on the final one) and returns false to stop, when the read was superseded.
 */
export async function readPage(options: {
  operationId: string
  first: () => Promise<FindResponse>
  next: () => Promise<FindResponse>
  /** The loaded part of the page this read goes on from. */
  base?: PageSoFar
  apply: (page: PageSoFar, last: boolean) => boolean
}): Promise<boolean> {
  const { operationId, first, next, base, apply } = options
  let documents: unknown[] = base?.documents ?? []
  let firstIndex: number | undefined = base?.firstIndex
  let appended = base !== undefined
  let response = await first()
  firstIndex ??= response.firstIndex
  for (;;) {
    documents = documents.concat(fromIpc<unknown[]>(response.documents))
    const last = response.more !== 'next'
    const applied = apply(
      {
        documents,
        firstIndex,
        hasMore: response.hasMore,
        durationMs: (base?.durationMs ?? 0) + response.durationMs,
        bytes: (base?.bytes ?? 0) + (response.bytes ?? 0),
        ...(response.more ? { partial: true } : {}),
        ...(last ? {} : { loadingBy: operationId }),
        ...(appended ? { appended } : {})
      },
      last
    )
    if (!applied) return false
    if (last) return true
    appended = true
    response = await next()
  }
}
