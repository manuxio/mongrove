/**
 * The *Paste documents* dialog (features/paste-documents.md, mockup 16): the pasted text,
 * editable, with its errors; the documents found; `_id` handling and numeric types; then the
 * batched write with progress, stop and a final summary. Nothing is written before the
 * paste button.
 */
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PasteEntry, PasteParseError } from '@shared/documents/paste-parser'
import {
  PASTE_SUGGEST_IMPORT_ABOVE,
  type PasteIdMode,
  type PasteNumericMode
} from '@shared/types/paste'
import { Button } from '@renderer/components/ui/Button'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { EnvironmentBadge } from '../../connections/EnvironmentBadge'
import { useErrorText } from '../../connections/error-text'
import { useSavedConnection } from '../../connections/store'
import { updateQueryTab } from '../../query/store'
import { useTabsStore } from '../../tabs/store'
import { PasteOptions } from './PasteOptions'
import { PastePreviewList } from './PastePreviewList'
import { PasteSummaryView } from './PasteSummaryView'
import { buildPreview, nothingDone, validDocuments, type PasteSummary } from './paste-model'
import type { PasteRequest } from './paste-store'
import { writePastedDocuments } from './paste-write'
import { usePasteLock } from './usePasteLock'

/** Errors listed under the text; the rest are counted. */
const LISTED_ERRORS = 3

type Phase = 'edit' | 'writing' | 'done'

interface PasteDialogProps {
  request: PasteRequest
  onClose: () => void
}

export function PasteDialog({ request, onClose }: PasteDialogProps): React.JSX.Element {
  const { t, i18n } = useTranslation('paste')
  const errorText = useErrorText()
  const { target } = request
  const connection = useSavedConnection(target.connectionId)
  const lock = usePasteLock(request.tabId, connection)
  const typedConfirmation = connection?.config.appearance.typedConfirmation ?? false

  const [text, setText] = useState(request.text)
  const [idMode, setIdMode] = useState<PasteIdMode>('skip')
  const [numeric, setNumeric] = useState<PasteNumericMode>('keep')
  const [phase, setPhase] = useState<Phase>('edit')
  const [progress, setProgress] = useState(0)
  const [summary, setSummary] = useState<PasteSummary | null>(null)
  const [writeError, setWriteError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [stopping, setStopping] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const textarea = useRef<HTMLTextAreaElement | null>(null)

  // Parsing follows the text a render later, so typing never waits for it.
  const parsedText = useDeferredValue(text)
  const preview = useMemo(() => buildPreview(parsedText, numeric), [parsedText, numeric])
  const documents = useMemo(() => validDocuments(preview), [preview])
  const errors = preview.entries.flatMap((entry) => (entry.error ? [entry.error] : []))

  const errorMessage = (error: PasteParseError): string => {
    const message = i18n.exists(error.code)
      ? i18n.t(error.code, error.values ?? {})
      : i18n.t('errors:query.invalidValue')
    return t('errorAt', { ...error.position, message })
  }

  const showEntry = (entry: PasteEntry): void => {
    const element = textarea.current
    if (!element || entry.end <= entry.start) return
    element.focus()
    element.setSelectionRange(entry.start, entry.end)
  }

  const refreshTabs = (): void => {
    for (const tab of useTabsStore.getState().tabs) {
      if (
        tab.kind === 'query' &&
        tab.connectionId === target.connectionId &&
        tab.database === target.database &&
        tab.collection === target.collection
      ) {
        updateQueryTab(tab.id, (state) => ({ ...state, autoRun: true }))
      }
    }
  }

  const write = async (confirmName?: string): Promise<void> => {
    const controller = new AbortController()
    abort.current = controller
    setPhase('writing')
    setProgress(0)
    setWriteError(null)
    try {
      const result = await writePastedDocuments({
        target,
        documents,
        idMode,
        ...(confirmName === undefined ? {} : { confirmName }),
        signal: controller.signal,
        onProgress: (written) => setProgress(written)
      })
      if (result.error !== undefined) setWriteError(errorText(result.error))
      if (result.error !== undefined && nothingDone(result)) {
        setPhase('edit')
        return
      }
      setSummary(result)
      setPhase('done')
      if (result.inserted + result.replaced > 0) refreshTabs()
    } finally {
      abort.current = null
      setStopping(false)
    }
  }

  const start = (): void => {
    if (documents.length === 0 || lock.locked) return
    if (idMode === 'replace' && typedConfirmation) setConfirming(true)
    else void write()
  }

  const stop = (): void => {
    abort.current?.abort()
    setStopping(true)
  }

  const requestClose = (): void => {
    if (phase === 'writing') stop()
    else onClose()
  }

  const sourceText = preview.internal
    ? t('source.internal')
    : request.fileName
      ? t('source.file', { name: request.fileName })
      : t('source.clipboard')

  const header = (
    <span className="flex flex-wrap items-center gap-2 text-fg-muted">
      {t('into')}
      <EnvironmentBadge environment={connection?.config.appearance.environment ?? 'none'} />
      <span className="text-fg">
        {t('target', {
          connection: connection?.config.name ?? '',
          database: target.database,
          collection: target.collection
        })}
      </span>
    </span>
  )

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestClose()
        }}
        title={t('title')}
        headerActions={header}
        closeLabel={t('cancel')}
        size="full"
        layout="custom"
      >
        <DialogBody flush>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 border-r border-border px-5 py-4">
            <div className="flex items-baseline justify-between gap-2 text-ui-sm text-fg-muted">
              <span>{t('textLabel')}</span>
              <span>{sourceText}</span>
            </div>
            <CodeEditor
              ref={textarea}
              language="shell"
              value={text}
              onChange={setText}
              readOnly={phase !== 'edit'}
              autoFocus={request.text === ''}
              placeholder={t('textPlaceholder')}
              aria-label={t('textLabel')}
              invalid={errors.length > 0}
              className="min-h-0 flex-1"
            />
            {errors.length > 0 && (
              <div
                role="alert"
                className="flex flex-col gap-0.5 rounded-control border border-danger/40 bg-danger/10 px-3 py-2"
              >
                {errors.slice(0, LISTED_ERRORS).map((error, index) => (
                  <InlineStatus key={index} tone="danger">
                    {errorMessage(error)}
                  </InlineStatus>
                ))}
                {errors.length > LISTED_ERRORS && (
                  <span className="text-ui-sm text-fg-muted">
                    {t('moreErrors', { count: errors.length - LISTED_ERRORS })}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="flex w-[26rem] shrink-0 flex-col gap-3 overflow-auto px-5 py-4">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold">{t('found', { count: preview.entries.length })}</span>
              <span className="text-ui-sm text-fg-muted">
                {t('validCount', { count: preview.valid })}
              </span>
              {preview.invalid > 0 && (
                <span className="text-ui-sm text-danger">
                  {t('invalidCount', { count: preview.invalid })}
                </span>
              )}
            </p>
            {preview.entries.length > 0 && (
              <PastePreviewList entries={preview.entries} idMode={idMode} onShowEntry={showEntry} />
            )}
            {documents.length > PASTE_SUGGEST_IMPORT_ABOVE && (
              <InlineStatus tone="warning">
                {t('suggestImport', { count: documents.length })}
              </InlineStatus>
            )}
            {request.tooLarge && <InlineStatus tone="warning">{t('tooLarge')}</InlineStatus>}
            <PasteOptions
              idMode={idMode}
              onIdModeChange={setIdMode}
              numeric={numeric}
              onNumericChange={setNumeric}
              disabled={phase !== 'edit'}
            />
            {lock.locked && (
              <div className="flex flex-wrap items-center gap-2">
                <InlineStatus tone="warning">
                  {lock.writable ? t('locked.tab') : t('locked.access')}
                </InlineStatus>
                {lock.writable && (
                  <Button size="sm" onClick={lock.unlock}>
                    {t('locked.unlock')}
                  </Button>
                )}
              </div>
            )}
            {phase === 'writing' && (
              <div className="flex flex-col gap-1">
                <progress
                  aria-label={t('progressLabel')}
                  max={documents.length}
                  value={progress}
                  className="w-full accent-accent"
                />
                <InlineStatus tone="busy" role="status">
                  {stopping
                    ? t('stopping')
                    : t('writing', { written: progress, total: documents.length })}
                </InlineStatus>
              </div>
            )}
            {summary && <PasteSummaryView summary={summary} />}
          </div>
        </DialogBody>
        <DialogFooter
          start={
            writeError ? (
              <InlineStatus tone="danger" role="alert">
                {writeError}
              </InlineStatus>
            ) : (
              <span className="text-ui-sm text-fg-muted">{t('hint')}</span>
            )
          }
        >
          {phase === 'writing' ? (
            <Button variant="secondary" onClick={stop} disabled={stopping}>
              {t('stop')}
            </Button>
          ) : phase === 'done' ? (
            <Button variant="primary" onClick={onClose}>
              {t('summary.close')}
            </Button>
          ) : (
            <>
              <Button variant="subtle" onClick={onClose}>
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={start}
                disabled={documents.length === 0 || lock.locked}
              >
                {t('paste', { count: documents.length })}
              </Button>
            </>
          )}
        </DialogFooter>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirmReplace.title')}
        message={t('confirmReplace.message', {
          namespace: `${target.database}.${target.collection}`
        })}
        confirmLabel={t('confirmReplace.confirm')}
        danger
        typedConfirmation={target.collection}
        onConfirm={() => void write(target.collection)}
      />
      {lock.dialog}
    </>
  )
}
