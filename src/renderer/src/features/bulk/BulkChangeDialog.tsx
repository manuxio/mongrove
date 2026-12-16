import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fromIpc } from '@shared/bson-serialize'
import type {
  BulkDeleteResponse,
  BulkKind,
  BulkPreviewResponse,
  BulkUpdateResponse
} from '@shared/types/bulk'
import type { CollectionRef } from '@shared/types/explorer'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { FieldHint } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { TextField } from '@renderer/components/ui/TextField'
import { randomId } from '@renderer/lib/random-id'
import { toOperationError } from '../query/actions'
import { ShellField } from '../query/ShellField'
import type { OperationError } from '../query/state'
import { useOperationErrorText } from '../query/use-query-controller'
import { StopIcon } from '../results/icons'
import { documentRoots, rootRowId } from '../results/tree-model'
import { TreeView } from '../results/TreeView'
import {
  confirmBlocker,
  textsKey,
  validateBulkTexts,
  type BulkTexts,
  type PreviewState
} from './bulk-model'

export interface BulkChangeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  kind: BulkKind
  target: CollectionRef
  /** The tab's Query text, the starting filter. */
  initialFilter: string
  /** The tab is locked (its own lock or read-only access): the change cannot run. */
  readOnly: boolean
  /** The connection asks for the collection name before destructive operations. */
  typedConfirmation: boolean
  /** Time limit of the preview reads (the tab's timeout), when set. */
  maxTimeMS?: number
  /** Called after the change ran, to reload the tab's results. */
  onChanged: () => void
}

interface Sample {
  before: unknown
  after: unknown
}

type Outcome =
  | { kind: 'updated'; response: BulkUpdateResponse }
  | { kind: 'deleted'; response: BulkDeleteResponse }
  | { kind: 'cancelled' }

/** Update / Delete documents by filter, with count, before/after preview and confirmation. */
export function BulkChangeDialog(props: BulkChangeDialogProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.kind === 'update' ? t('dialog.updateTitle') : t('dialog.deleteTitle')}
      description={`${props.target.database}.${props.target.collection}`}
      size="xl"
      layout="custom"
    >
      {/* Remounted on every opening: texts, preview and result start fresh. Keys, pastes and
          drops stay in the dialog: the portal bubbles React events to the tab, whose Ctrl+Enter
          runs the query and whose paste handler adds documents. */}
      {props.open && (
        <div
          className="contents"
          onKeyDown={(event) => event.stopPropagation()}
          onPaste={(event) => event.stopPropagation()}
          onDrop={(event) => event.stopPropagation()}
        >
          <BulkChangeBody {...props} />
        </div>
      )}
    </Dialog>
  )
}

function BulkChangeBody({
  onOpenChange,
  kind,
  target,
  initialFilter,
  readOnly,
  typedConfirmation,
  maxTimeMS,
  onChanged
}: BulkChangeDialogProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const errorText = useOperationErrorText()
  const filterId = useId()
  const updateId = useId()
  const [texts, setTexts] = useState<BulkTexts>({ filter: initialFilter, update: '' })
  const [preview, setPreview] = useState<PreviewState | null>(null)
  const [previewError, setPreviewError] = useState<OperationError | null>(null)
  const [running, setRunning] = useState<'preview' | 'change' | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [changeError, setChangeError] = useState<OperationError | null>(null)
  const [typed, setTyped] = useState('')
  const operationRef = useRef<string | null>(null)

  const validation = useMemo(() => validateBulkTexts(kind, texts), [kind, texts])
  const typedName = typedConfirmation ? target.collection : null
  const blocker = confirmBlocker({
    kind,
    texts,
    preview,
    readOnly,
    typedName,
    typed,
    busy: running !== null || outcome !== null
  })

  const cancelRunning = useCallback(() => {
    const id = operationRef.current
    if (id) window.api.bulk.cancel(id).catch(() => undefined)
  }, [])

  // Closing the dialog stops whatever is still running.
  useEffect(() => cancelRunning, [cancelRunning])

  const runPreview = useCallback(async () => {
    if (!validation.valid) return
    const operationId = randomId()
    operationRef.current = operationId
    setRunning('preview')
    setPreviewError(null)
    try {
      const response: BulkPreviewResponse = await window.api.bulk.preview({
        ...target,
        operationId,
        kind,
        filter: texts.filter,
        ...(kind === 'update' ? { update: texts.update } : {}),
        ...(maxTimeMS !== undefined ? { maxTimeMS } : {})
      })
      if (operationRef.current !== operationId) return
      setPreview({ key: textsKey(kind, texts), response })
    } catch (error) {
      if (operationRef.current !== operationId) return
      setPreview(null)
      setPreviewError(toOperationError(error))
    } finally {
      if (operationRef.current === operationId) {
        operationRef.current = null
        setRunning(null)
      }
    }
  }, [kind, maxTimeMS, target, texts, validation.valid])

  // Deletes need no further input: the preview of the tab's filter runs at once.
  const autoPreview = useRef(kind === 'delete')
  useEffect(() => {
    if (!autoPreview.current) return
    autoPreview.current = false
    void runPreview()
  }, [runPreview])

  const runChange = async (): Promise<void> => {
    if (blocker !== null) return
    const operationId = randomId()
    operationRef.current = operationId
    setRunning('change')
    setChangeError(null)
    const confirm = typedName !== null ? { confirmName: typed } : {}
    try {
      if (kind === 'update') {
        const response = await window.api.bulk.update({
          ...target,
          operationId,
          filter: texts.filter,
          update: texts.update,
          ...confirm
        })
        setOutcome({ kind: 'updated', response })
      } else {
        const response = await window.api.bulk.delete({
          ...target,
          operationId,
          filter: texts.filter,
          ...confirm
        })
        setOutcome({ kind: 'deleted', response })
      }
      onChanged()
    } catch (error) {
      const operationError = toOperationError(error)
      if (operationError.code === QUERY_ERROR_CODES.cancelled) {
        // Part of the documents may have changed already.
        setOutcome({ kind: 'cancelled' })
        onChanged()
      } else {
        setChangeError(operationError)
      }
    } finally {
      operationRef.current = null
      setRunning(null)
    }
  }

  const response = preview?.response ?? null
  const samples = useMemo(() => (response ? fromIpc<Sample[]>(response.samples) : []), [response])
  const matched = response?.matchedCount ?? 0
  const blockerText: Partial<Record<NonNullable<typeof blocker>, string>> = {
    locked: t('dialog.locked'),
    preview: t('dialog.previewRequired'),
    stale: t('dialog.stale'),
    noMatch: t('dialog.noChange')
  }
  const hint = blocker !== null && running === null ? blockerText[blocker] : undefined

  return (
    <DialogForm onSubmit={() => void runChange()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
            <ShellField
              id={filterId}
              label={t('dialog.filter')}
              value={texts.filter}
              onChange={(filter) => setTexts((s) => ({ ...s, filter }))}
              validation={validation.filter}
              placeholder="{}"
            />
            {kind === 'update' && (
              <ShellField
                id={updateId}
                label={t('dialog.update')}
                value={texts.update}
                onChange={(update) => setTexts((s) => ({ ...s, update }))}
                validation={texts.update === '' ? { ok: true, value: {} } : validation.update}
                placeholder={t('dialog.updatePlaceholder')}
              />
            )}
            <span />
            <FieldHint id={`${filterId}-hint`}>
              {kind === 'update'
                ? `${t('dialog.filterHint')} ${t('dialog.updateHint')}`
                : t('dialog.filterHint')}
            </FieldHint>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => void runPreview()}
              disabled={!validation.valid || running !== null || outcome !== null}
            >
              {preview ? t('dialog.previewAgain') : t('dialog.preview')}
            </Button>
            {running !== null && (
              <>
                <InlineStatus tone="busy" role="status">
                  {running === 'preview' ? t('dialog.previewing') : t('dialog.running')}
                </InlineStatus>
                <Button variant="danger-outline" size="sm" onClick={cancelRunning}>
                  <StopIcon className="size-3.5" />
                  {t('dialog.stop')}
                </Button>
              </>
            )}
          </div>

          {previewError && <ErrorLine error={errorText(previewError)} />}

          {response && (
            <div className="flex flex-col gap-3">
              <InlineStatus tone="neutral" role="status">
                {t('dialog.matched', { count: matched })}
              </InlineStatus>
              {response.emptyFilter && (
                <InlineStatus tone="warning" role="alert" className="font-semibold">
                  {t('dialog.allDocuments')}
                </InlineStatus>
              )}
              {response.issue && (
                <InlineStatus tone="warning">
                  {t(response.issue.code, { ns: 'common', detail: response.issue.detail ?? '' })}
                </InlineStatus>
              )}
              <SamplePreview kind={kind} samples={samples} unavailable={!!response.issue} />
              {matched > 0 && <p className="text-ui-sm text-fg-muted">{t('dialog.concurrent')}</p>}
            </div>
          )}

          {typedName !== null && outcome === null && (
            <TextField
              label={t('confirm.typeToConfirm', { ns: 'ui', text: typedName })}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              mono
            />
          )}

          {changeError && <ErrorLine error={errorText(changeError)} />}
          {outcome && <OutcomeLine outcome={outcome} />}
        </div>
      </DialogBody>
      <DialogFooter start={hint ? <span className="text-fg-muted">{hint}</span> : undefined}>
        {outcome ? (
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            {t('dialog.close')}
          </Button>
        ) : (
          <>
            <Button variant="subtle" onClick={() => onOpenChange(false)}>
              {t('dialog.cancel')}
            </Button>
            <Button type="submit" variant="danger" disabled={blocker !== null}>
              {kind === 'update'
                ? t('dialog.confirmUpdate', { count: matched })
                : t('dialog.confirmDelete', { count: matched })}
            </Button>
          </>
        )}
      </DialogFooter>
    </DialogForm>
  )
}

function ErrorLine({
  error
}: {
  error: { title: string; detail: string | null }
}): React.JSX.Element {
  return (
    <InlineStatus tone="danger" role="alert">
      {error.detail ? `${error.title} ${error.detail}` : error.title}
    </InlineStatus>
  )
}

function OutcomeLine({ outcome }: { outcome: Outcome }): React.JSX.Element {
  const { t } = useTranslation('bulk')
  if (outcome.kind === 'cancelled') {
    return (
      <InlineStatus tone="warning" role="status">
        {t('result.cancelled')}
      </InlineStatus>
    )
  }
  return (
    <InlineStatus tone="success" role="status">
      {outcome.kind === 'updated'
        ? t('result.updated', {
            matched: outcome.response.matchedCount,
            modified: outcome.response.modifiedCount
          })
        : t('result.deleted', { count: outcome.response.deletedCount })}
    </InlineStatus>
  )
}

const TREE_BOX = 'h-64 min-h-0 overflow-hidden rounded-panel border border-border'

function SamplePreview({
  kind,
  samples,
  unavailable
}: {
  kind: BulkKind
  samples: readonly Sample[]
  unavailable: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation('bulk')
  const before = useMemo(
    () =>
      documentRoots(
        samples.map((sample) => sample.before),
        1
      ),
    [samples]
  )
  const after = useMemo(
    () =>
      documentRoots(
        samples.map((sample) => sample.after ?? {}),
        1
      ),
    [samples]
  )
  const expanded = useMemo(() => new Set(samples.map((_, index) => rootRowId(index))), [samples])

  if (samples.length === 0) return <p className="text-fg-muted">{t('dialog.noSamples')}</p>
  if (kind === 'delete') {
    return (
      <section className="flex flex-col gap-1">
        <h3 className="text-ui-sm font-semibold text-fg-muted">
          {t('dialog.deleteSamples', { count: samples.length })}
        </h3>
        <div className={TREE_BOX}>
          <TreeView roots={before} ariaLabel={t('dialog.deleteLabel')} initialExpanded={expanded} />
        </div>
      </section>
    )
  }
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-ui-sm font-semibold text-fg-muted">
        {t('dialog.samples', { count: samples.length })}
      </h3>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-ui-sm text-fg-muted">{t('dialog.before')}</span>
          <div className={TREE_BOX}>
            <TreeView
              roots={before}
              ariaLabel={t('dialog.beforeLabel')}
              initialExpanded={expanded}
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-ui-sm text-fg-muted">{t('dialog.after')}</span>
          {unavailable ? (
            <p className="text-fg-muted">{t('dialog.afterUnavailable')}</p>
          ) : (
            <div className={TREE_BOX}>
              <TreeView
                roots={after}
                ariaLabel={t('dialog.afterLabel')}
                initialExpanded={expanded}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
