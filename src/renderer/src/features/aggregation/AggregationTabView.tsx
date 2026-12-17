import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Splitter } from '@renderer/components/ui/Splitter'
import { usePersistedSize } from '@renderer/lib/use-persisted-size'
import { useSavedConnection } from '../connections/store'
import { useTabLock } from '../documents/useTabLock'
import type { AggregationTab } from '../tabs/types'
import { AggregationResultPanel } from './AggregationResultPanel'
import { AggregationToolbar } from './AggregationToolbar'
import { StageEditor } from './StageEditor'
import { StageList } from './StageList'
import { StagePreview } from './StagePreview'
import { runningOperations, silentRunRunning } from './state'
import { useAggregationController } from './use-aggregation-controller'
import { WriteConfirmDialog } from './WriteConfirmDialog'

/** Panel sizes in px: defaults, minimums, and the space the stage editor and result keep. */
const LIST = { key: 'mongrove.layout.aggregation.stageListWidth', initial: 240, min: 160 }
const PREVIEW = { key: 'mongrove.layout.aggregation.previewWidth', initial: 340, min: 200 }
const TOP = { key: 'mongrove.layout.aggregation.editorHeight', initial: 360, min: 160 }
const EDITOR_MIN_WIDTH = 240
const RESULT_MIN_HEIGHT = 192
/** Space taken by the two column splitters and their gaps. */
const COLUMN_GAPS = 24

/** Current size of an element (0 before the first layout). */
function useElementSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)))
}

/**
 * Content of an aggregation editor tab (PROJECT.md §5, features/aggregation-editor.md,
 * mockup 03): toolbar; pipeline, stage editor and per-stage preview; overall result with
 * Result / Query code / Explain.
 *
 * The stage list, stage editor and preview columns, and the height of that row against the
 * result, are resized by dragging the splitters (sizes kept in localStorage).
 *
 * Shortcuts: Ctrl+Enter anywhere in the tab, and F5 while the focus is in the tab, run the
 * pipeline (a pipeline ending with $out / $merge asks for confirmation first).
 */
export function AggregationTabView({ tab }: { tab: AggregationTab }): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const controller = useAggregationController(tab)
  const { state, update } = controller
  const connection = useSavedConnection(tab.connectionId)
  const lock = useTabLock(tab, connection)
  const [confirmingWrite, setConfirmingWrite] = useState(false)
  // An auto-refresh run is not shown as running (no Stop button blinking).
  const running =
    runningOperations(state).some((op) => op.kind === 'run') && !silentRunRunning(state)

  const regionRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const region = useElementSize(regionRef)
  const row = useElementSize(rowRef)
  const [listWidth, setListWidth] = usePersistedSize(LIST.key, LIST.initial, LIST.min)
  const [previewWidth, setPreviewWidth] = usePersistedSize(
    PREVIEW.key,
    PREVIEW.initial,
    PREVIEW.min
  )
  const [topHeight, setTopHeight] = usePersistedSize(TOP.key, TOP.initial, TOP.min)
  // Before the first layout the sizes are used as stored.
  const free = row.width > 0 ? row.width - COLUMN_GAPS - EDITOR_MIN_WIDTH : Infinity
  const listMax = free - PREVIEW.min
  const list = clamp(listWidth, LIST.min, listMax)
  const previewMax = free - list
  const preview = clamp(previewWidth, PREVIEW.min, previewMax)
  // Toolbar and gaps: the region's height minus the result's minimum, roughly.
  const topMax = region.height > 0 ? region.height - RESULT_MIN_HEIGHT - 72 : Infinity
  const top = clamp(topHeight, TOP.min, topMax)

  // $out / $merge only after explicit confirmation (the dialog also explains a locked tab).
  const requestRun = (): void => {
    if (controller.writes) setConfirmingWrite(true)
    else controller.run()
  }

  // A pipeline reopened from the history runs once, when first shown.
  const { autoRun } = state
  const { run } = controller
  useEffect(() => {
    if (!autoRun) return
    update((s) => ({ ...s, autoRun: false }))
    run()
  }, [autoRun, run, update])

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const runShortcut =
      (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey) ||
      (event.key === 'F5' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey)
    if (!runShortcut) return
    event.preventDefault()
    event.stopPropagation()
    requestRun()
  }

  return (
    <div
      ref={regionRef}
      role="region"
      aria-label={t('tab.label', { collection: tab.collection })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-3 px-4 pt-2 pb-4"
    >
      <AggregationToolbar
        controller={controller}
        connection={connection}
        running={running}
        onRun={requestRun}
      />
      <div ref={rowRef} className="flex min-h-0 shrink-0 gap-1.5" style={{ height: top }}>
        <div className="grid min-h-0 min-w-0 shrink-0" style={{ width: list }}>
          <StageList controller={controller} />
        </div>
        <Splitter
          value={list}
          min={LIST.min}
          max={Number.isFinite(listMax) ? Math.max(LIST.min, listMax) : 800}
          onChange={setListWidth}
          label={t('layout.resizeStages')}
        />
        <div className="grid min-h-0 min-w-0 flex-1">
          <StageEditor controller={controller} />
        </div>
        <Splitter
          value={preview}
          min={PREVIEW.min}
          max={Number.isFinite(previewMax) ? Math.max(PREVIEW.min, previewMax) : 900}
          onChange={setPreviewWidth}
          label={t('layout.resizePreview')}
          panelAfter
        />
        <div className="grid min-h-0 min-w-0 shrink-0" style={{ width: preview }}>
          <StagePreview controller={controller} />
        </div>
      </div>
      <Splitter
        value={top}
        min={TOP.min}
        max={Number.isFinite(topMax) ? Math.max(TOP.min, topMax) : 1200}
        onChange={setTopHeight}
        label={t('layout.resizeResult')}
        orientation="horizontal"
      />
      <AggregationResultPanel controller={controller} lock={lock} />
      <DeleteStageConfirm controller={controller} />
      <WriteConfirmDialog
        open={confirmingWrite}
        onOpenChange={setConfirmingWrite}
        controller={controller}
        connection={connection}
        locked={lock.readOnly}
      />
    </div>
  )
}

/** Confirmation before a stage is deleted (from the editor, the list or its context menu). */
function DeleteStageConfirm({
  controller
}: {
  controller: ReturnType<typeof useAggregationController>
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { deletingStageId, finishDeleteStage, state } = controller
  const index = state.stages.findIndex((stage) => stage.id === deletingStageId)
  const stage = state.stages[index]
  const values = { number: index + 1, operator: stage?.operator ?? '', name: stage?.name ?? '' }
  return (
    <ConfirmDialog
      open={stage !== undefined}
      onOpenChange={(open) => {
        if (!open) finishDeleteStage(false)
      }}
      title={t('stage.deleteConfirm.title')}
      message={
        stage?.name
          ? t('stage.deleteConfirm.messageNamed', values)
          : t('stage.deleteConfirm.message', values)
      }
      confirmLabel={t('stage.deleteConfirm.confirm')}
      danger
      onConfirm={() => finishDeleteStage(true)}
    />
  )
}
