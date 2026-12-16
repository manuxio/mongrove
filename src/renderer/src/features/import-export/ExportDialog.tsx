import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useIsServerMode } from '@renderer/platform/mode'
import { useAdminErrorText } from '../database-admin/errors'
import type { ImportExportDialog } from './dialog-store'
import { ExportDestinationStep } from './ExportDestinationStep'
import { ExportFormatStep } from './ExportFormatStep'
import { ExportReviewStep } from './ExportReviewStep'
import { SourceSummary, StepNav } from './ExportSidebar'
import { ExportSourceStep } from './ExportSourceStep'
import {
  EXPORT_STEPS,
  buildExportRequest,
  initialDraft,
  singleCollection,
  stepComplete,
  type ExportDraft,
  type ExportInit,
  type ExportStep
} from './export-model'
import { useJobsStore } from './jobs-store'
import { ModeSwitch } from './ModeSwitch'
import { useKeyedLoad } from './use-keyed-load'

/** Estimated documents of the source, when cheap to know. */
function useEstimate(init: ExportInit, draft: ExportDraft): number | null {
  const single = singleCollection(init, draft)
  let page: number | null = null
  if (draft.scope === 'page') {
    if (init.origin === 'shell') page = init.documents.length
    else if (init.origin !== 'tree') page = init.page.length
  }
  // Without a filter the collection metadata gives the count at once.
  const unfiltered =
    init.origin === 'tree'
      ? draft.query.filter.trim() === ''
      : init.origin === 'query' && init.query.filter.trim() === ''
  const key =
    page === null && single && unfiltered
      ? JSON.stringify([init.connectionId, single.database, single.collection])
      : null
  const estimate = useKeyedLoad(key, () =>
    single
      ? window.api.explorer.estimatedCount({ connectionId: init.connectionId, ...single })
      : Promise.resolve(null)
  )
  return page ?? (estimate.state === 'ready' ? estimate.value : null)
}

/** The export wizard (mockup 09): Source, Format and fields, Destination, Review and run. */
export function ExportDialog({
  dialog,
  onClose
}: {
  dialog: Extract<ImportExportDialog, { kind: 'export' }>
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const { init } = dialog
  const serverMode = useIsServerMode()
  const errorText = useAdminErrorText()
  const [draft, setDraft] = useState<ExportDraft>(() => initialDraft(init))
  const [step, setStep] = useState<ExportStep>(init.origin === 'tree' ? 'source' : 'format')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const estimated = useEstimate(init, draft)
  const onChange = useCallback((next: ExportDraft) => setDraft(next), [])

  const index = EXPORT_STEPS.indexOf(step)
  const complete = (s: ExportStep): boolean => stepComplete(s, init, draft, serverMode)
  const reachable = (s: ExportStep): boolean =>
    EXPORT_STEPS.slice(0, EXPORT_STEPS.indexOf(s)).every(complete)
  const last = step === 'review'

  const run = async (): Promise<void> => {
    const request = buildExportRequest(init, draft, serverMode)
    if (!request || busy) return
    setBusy(true)
    setFailure(null)
    try {
      const { jobId } = await window.api.importExport.exportData(request)
      useJobsStore.getState().started(jobId, serverMode)
      onClose()
    } catch (error) {
      setFailure(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  const next = (): void => {
    if (!complete(step)) return
    if (last) void run()
    else setStep(EXPORT_STEPS[index + 1] ?? step)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('export.title')}
      headerActions={<ModeSwitch dialog={dialog} />}
      size="xl"
      layout="custom"
    >
      <DialogBody flush>
        <div className="flex min-h-[28rem] w-full">
          <aside className="flex w-60 shrink-0 flex-col justify-between gap-4 border-r border-border p-3">
            <StepNav step={step} reachable={reachable} onSelect={setStep} />
            <SourceSummary init={init} draft={draft} estimated={estimated} />
          </aside>
          <div className="min-w-0 flex-1 overflow-auto px-5 py-4">
            {step === 'source' && (
              <ExportSourceStep init={init} draft={draft} onChange={onChange} />
            )}
            {step === 'format' && (
              <ExportFormatStep init={init} draft={draft} onChange={onChange} />
            )}
            {step === 'destination' && (
              <ExportDestinationStep init={init} draft={draft} onChange={onChange} />
            )}
            {step === 'review' && <ExportReviewStep init={init} draft={draft} />}
            {failure && (
              <InlineStatus tone="danger" role="alert" className="mt-4">
                {failure}
              </InlineStatus>
            )}
          </div>
        </div>
      </DialogBody>
      <DialogFooter
        start={<span className="text-ui-sm text-fg-muted">{t('export.background')}</span>}
      >
        {index > 0 && (
          <Button variant="secondary" onClick={() => setStep(EXPORT_STEPS[index - 1] ?? step)}>
            {t('dialog.back')}
          </Button>
        )}
        <Button variant="primary" onClick={next} disabled={!complete(step) || busy}>
          {last ? t('export.run') : t(`export.next.${EXPORT_STEPS[index + 1] ?? step}`)}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
