/**
 * Aggregation operations of a tab: run (a page), $out / $merge run, count, explain, per-stage
 * preview, stop. They call `window.api.aggregation` and record the outcome in the per-tab
 * store. Every call gets a fresh operation id; responses of superseded calls are ignored.
 */
import { fromIpc } from '@shared/bson-serialize'
import type { AggregationOptionsText, PipelineStageText } from '@shared/types/aggregation'
import type { ReadPreferenceMode } from '@shared/types/connection'
import type { CollectionRef } from '@shared/types/explorer'
import { randomId } from '@renderer/lib/random-id'
import { toOperationError } from '../query/actions'
import { parseTimeoutField, type OperationError } from '../query/state'
import {
  cancelOperation,
  completeCount,
  completeExplain,
  completePreview,
  completeRun,
  completeWrite,
  failOperation,
  runningOperations,
  sameStages,
  startCount,
  startExplain,
  startPreview,
  startRun,
  type AggregationOperationKind,
  type AggregationTabState,
  type RunResult
} from './state'
import { getAggregationTab, updateAggregationTab } from './store'
import { explainVerbosity } from '../explain/display'
import { downloadStepMb, readBudget, readPage } from '../results/read-page'
import { useSettingsStore } from '../settings/settings-store'

interface RequestOptions {
  readPreference?: ReadPreferenceMode
  maxTimeMS?: number
  options: AggregationOptionsText
}

function requestOptions(state: AggregationTabState): RequestOptions {
  const options: RequestOptions = { options: { ...state.options } }
  if (state.readPreference) options.readPreference = state.readPreference
  const timeout = parseTimeoutField(state.timeoutMs)
  if (typeof timeout === 'number') options.maxTimeMS = timeout
  return options
}

function cancelRemote(operationId: string): void {
  window.api.aggregation.cancel(operationId).catch(() => {
    // The operation may already be over.
  })
}

function supersede(tabId: string, kind: AggregationOperationKind): void {
  const op = getAggregationTab(tabId)[kind]
  if (op.status === 'running' && op.operationId) {
    const id = op.operationId
    updateAggregationTab(tabId, (state) => cancelOperation(state, kind, id))
    cancelRemote(id)
  }
}

/** How a run ended: `skipped` when another call replaced it or it was stopped. */
export type RunOutcome =
  { status: 'done' } | { status: 'error'; error: OperationError } | { status: 'skipped' }

/**
 * Loads one page of the pipeline's result. Resolves once the store is updated. `silent`:
 * an auto-refresh run (features/auto-refresh.md), the shown result stays on screen. `reload`:
 * the shown page read again. `resume`: goes on with a page not completely loaded.
 */
export async function runPipeline(
  tabId: string,
  target: CollectionRef,
  stages: PipelineStageText[],
  page: number,
  pageSize: number,
  options: { silent?: boolean; reload?: boolean; resume?: boolean } = {}
): Promise<RunOutcome> {
  supersede(tabId, 'run')
  const operationId = randomId()
  const silent = options.silent === true
  const resume = options.resume === true
  const shown = getAggregationTab(tabId).run.result
  const samePage = shown !== null && sameStages(shown.stages, stages) && shown.page === page
  // Read again: the shown page is replaced at once, at the end.
  const replace = silent || options.reload === true
  const stepMb = downloadStepMb(useSettingsStore.getState())
  updateAggregationTab(tabId, (state) =>
    startRun(state, operationId, {
      stages,
      page,
      pageSize,
      write: false,
      ...(silent ? { silent } : {}),
      ...(resume ? { resume } : {})
    })
  )
  try {
    let loaded = 0
    let hasMore = false
    const applied = await readPage({
      operationId,
      first: () =>
        window.api.aggregation.aggregate({
          ...target,
          ...requestOptions(getAggregationTab(tabId)),
          operationId,
          stages,
          page,
          pageSize,
          maxBytes: readBudget(stepMb, replace && samePage ? shown.bytes : 0),
          ...(resume && shown ? { offset: shown.documents.length } : {})
        }),
      next: () =>
        window.api.aggregation.aggregateNext({ connectionId: target.connectionId, operationId }),
      ...(resume && shown ? { base: shown } : {}),
      apply: (part, last) => {
        const before = getAggregationTab(tabId).run
        if (replace && !last)
          return before.operationId === operationId && before.status === 'running'
        const { appended, ...rest } = part
        const result: RunResult = {
          ...rest,
          // A page replaced at once is not an addition to the one shown before.
          ...(appended && !replace ? { appended } : {}),
          stages,
          page,
          pageSize,
          ...(silent ? { silent } : {})
        }
        updateAggregationTab(tabId, (state) => completeRun(state, operationId, result))
        loaded = part.documents.length
        hasMore = part.hasMore
        return getAggregationTab(tabId).run.result === result
      }
    })
    if (!applied) return { status: 'skipped' }
    // The whole result fits in the first page: its count is known without asking.
    if (page === 0 && !hasMore) {
      supersede(tabId, 'count')
      const countId = randomId()
      updateAggregationTab(tabId, (state) =>
        completeCount(startCount(state, countId, stages), countId, loaded)
      )
    }
    return { status: 'done' }
  } catch (error) {
    const failure = toOperationError(error)
    let applied = false
    updateAggregationTab(tabId, (state) => {
      const next = failOperation(state, 'run', operationId, failure)
      applied = next !== state
      return next
    })
    return applied ? { status: 'error', error: failure } : { status: 'skipped' }
  }
}

/** "Download more": goes on with the shown page, up to one more step. */
export async function loadMore(tabId: string, target: CollectionRef): Promise<void> {
  const { result, status } = getAggregationTab(tabId).run
  if (!result?.partial || status === 'running') return
  await runPipeline(tabId, target, result.stages, result.page, result.pageSize, { resume: true })
}

/** Runs a pipeline ending with $out / $merge (already confirmed by the user). */
export async function runWritePipeline(
  tabId: string,
  target: CollectionRef,
  stages: PipelineStageText[],
  confirmName: string | undefined
): Promise<void> {
  supersede(tabId, 'run')
  const operationId = randomId()
  const pageSize = getAggregationTab(tabId).pageSize
  updateAggregationTab(tabId, (state) =>
    startRun(state, operationId, { stages, page: 0, pageSize, write: true })
  )
  try {
    const response = await window.api.aggregation.write({
      ...target,
      ...requestOptions(getAggregationTab(tabId)),
      operationId,
      stages,
      ...(confirmName === undefined ? {} : { confirmName })
    })
    updateAggregationTab(tabId, (state) =>
      completeWrite(state, operationId, {
        target: response.target,
        durationMs: response.durationMs
      })
    )
  } catch (error) {
    updateAggregationTab(tabId, (state) =>
      failOperation(state, 'run', operationId, toOperationError(error))
    )
  }
}

export async function runCount(
  tabId: string,
  target: CollectionRef,
  stages: PipelineStageText[]
): Promise<void> {
  supersede(tabId, 'count')
  const operationId = randomId()
  updateAggregationTab(tabId, (state) => startCount(state, operationId, stages))
  try {
    const response = await window.api.aggregation.count({
      ...target,
      ...requestOptions(getAggregationTab(tabId)),
      operationId,
      stages
    })
    updateAggregationTab(tabId, (state) => completeCount(state, operationId, response.count))
  } catch (error) {
    updateAggregationTab(tabId, (state) =>
      failOperation(state, 'count', operationId, toOperationError(error))
    )
  }
}

export async function runExplain(
  tabId: string,
  target: CollectionRef,
  stages: PipelineStageText[]
): Promise<void> {
  supersede(tabId, 'explain')
  const operationId = randomId()
  updateAggregationTab(tabId, (state) => startExplain(state, operationId, stages))
  try {
    const response = await window.api.aggregation.explain({
      ...target,
      ...requestOptions(getAggregationTab(tabId)),
      verbosity: explainVerbosity(getAggregationTab(tabId).explainDisplay),
      operationId,
      stages
    })
    const raw = fromIpc<unknown>(response.raw)
    updateAggregationTab(tabId, (state) =>
      completeExplain(state, operationId, {
        summary: response.summary,
        plan: response.plan,
        raw
      })
    )
  } catch (error) {
    updateAggregationTab(tabId, (state) =>
      failOperation(state, 'explain', operationId, toOperationError(error))
    )
  }
}

/** The first `limit` documents leaving `stages` (per-stage preview). */
export async function runPreview(
  tabId: string,
  target: CollectionRef,
  stages: PipelineStageText[],
  limit: number,
  key: string
): Promise<void> {
  supersede(tabId, 'preview')
  const operationId = randomId()
  updateAggregationTab(tabId, (state) => startPreview(state, operationId, key))
  try {
    const response = await window.api.aggregation.preview({
      ...target,
      ...requestOptions(getAggregationTab(tabId)),
      operationId,
      stages,
      limit
    })
    const documents = fromIpc<unknown[]>(response.documents)
    updateAggregationTab(tabId, (state) =>
      completePreview(state, operationId, documents, response.durationMs)
    )
  } catch (error) {
    updateAggregationTab(tabId, (state) =>
      failOperation(state, 'preview', operationId, toOperationError(error))
    )
  }
}

/** Stops one kind of operation, or every running operation of the tab. */
export function stopOperations(tabId: string, kind?: AggregationOperationKind): void {
  for (const op of runningOperations(getAggregationTab(tabId))) {
    if (kind && op.kind !== kind) continue
    updateAggregationTab(tabId, (state) => cancelOperation(state, op.kind, op.id))
    cancelRemote(op.id)
  }
}
