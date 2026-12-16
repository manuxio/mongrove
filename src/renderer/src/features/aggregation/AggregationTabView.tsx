import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSavedConnection } from '../connections/store'
import { useTabLock } from '../documents/useTabLock'
import type { AggregationTab } from '../tabs/types'
import { AggregationResultPanel } from './AggregationResultPanel'
import { AggregationToolbar } from './AggregationToolbar'
import { StageEditor } from './StageEditor'
import { StageList } from './StageList'
import { StagePreview } from './StagePreview'
import { runningOperations } from './state'
import { useAggregationController } from './use-aggregation-controller'
import { WriteConfirmDialog } from './WriteConfirmDialog'

/**
 * Content of an aggregation editor tab (PROJECT.md §5, features/aggregation-editor.md,
 * mockup 03): toolbar; pipeline, stage editor and per-stage preview; overall result with
 * Result / Query code / Explain.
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
  const running = runningOperations(state).some((op) => op.kind === 'run')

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
      <div className="grid min-h-64 flex-[3] grid-cols-[minmax(12rem,16rem)_minmax(0,1fr)_minmax(14rem,22rem)] gap-3">
        <StageList controller={controller} />
        <StageEditor controller={controller} />
        <StagePreview controller={controller} />
      </div>
      <AggregationResultPanel controller={controller} lock={lock} />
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
