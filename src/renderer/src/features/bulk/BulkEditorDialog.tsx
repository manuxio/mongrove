import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject
} from 'react'
import { useTranslation } from 'react-i18next'
import { bulkShellCode } from '@shared/bulk/builder'
import { parseShellField } from '@shared/query/parse-shell'
import type { BulkKind } from '@shared/types/bulk'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '@renderer/components/ui/Button'
import {
  useCloseGuard,
  useDiscardChanges,
  useRegisterCloseGuard,
  type CloseGuard
} from '@renderer/components/ui/DiscardChanges'
import { Dialog, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { randomId } from '@renderer/lib/random-id'
import { useOperationErrorText } from '../query/use-query-controller'
import { WriteErrorDetails } from '../documents/WriteErrorDetails'
import { StopIcon } from '../results/icons'
import { openShell } from '../shell/open'
import { confirmBlocker, needsRunAnyway, type ConfirmBlocker } from './bulk-model'
import type { BulkScope } from './bulk-store'
import { ChangesSection } from './ChangesSection'
import { CodePanel } from './CodePanel'
import {
  batchSizeOf,
  computedPaths,
  currentChange,
  editorReducer,
  hasUnsavedInput,
  initialEditorState,
  type EditorMode
} from './editor-reducer'
import { FilterSection } from './FilterSection'
import { PreviewPane } from './PreviewPane'
import { RunResult } from './RunResult'
import { RunSection } from './RunSection'
import { previewKey, useAutoPreview, type PreviewInput } from './use-auto-preview'
import { useBulkRun } from './use-bulk-run'
import { useLiveCount } from './use-live-count'

export interface BulkEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  kind: BulkKind
  target: CollectionRef
  /** The tab's Query text, the starting filter. */
  initialFilter: string
  /** `_id`s of the documents selected in the tab (may be empty). */
  selection: readonly unknown[]
  scope: BulkScope
  /** The tab is locked (its own lock or read-only access): the change cannot run. */
  readOnly: boolean
  /** The connection asks for the collection name before destructive operations. */
  typedConfirmation: boolean
  /** Time limit of the preview reads and counts (the tab's timeout), when set. */
  maxTimeMS?: number
  /** Called after the change ran, to reload the tab's results. */
  onChanged: () => void
}

/**
 * The bulk change editor (features/bulk-changes.md): documents, changes, run options and
 * a live diff preview, in a full-height dialog.
 */
export function BulkEditorDialog(props: BulkEditorDialogProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const [mode, setMode] = useState<{ mode: EditorMode; request: number }>({
    mode: 'builder',
    request: 0
  })
  const onModeApplied = useCallback(
    (applied: EditorMode) =>
      setMode((current) => (current.mode === applied ? current : { ...current, mode: applied })),
    []
  )
  // Escape, the close button and a click outside go through the body, which asks before
  // discarding what was typed.
  const { guardRef: closeGuardRef, onOpenChange: onDialogOpenChange } = useCloseGuard(
    props.onOpenChange
  )
  return (
    <Dialog
      open={props.open}
      onOpenChange={onDialogOpenChange}
      title={props.kind === 'update' ? t('editor.updateTitle') : t('editor.deleteTitle')}
      description={`${props.target.database}.${props.target.collection}`}
      size="workspace"
      layout="custom"
      headerActions={
        props.kind === 'update' && props.open ? (
          <SegmentedControl<EditorMode>
            ariaLabel={t('editor.modeLabel')}
            size="sm"
            value={mode.mode}
            onChange={(next) =>
              setMode((current) => ({ mode: next, request: current.request + 1 }))
            }
            options={[
              { value: 'builder', label: t('editor.builder') },
              { value: 'code', label: t('editor.code') }
            ]}
          />
        ) : undefined
      }
    >
      {/* Remounted on every opening: everything starts fresh. Keys, pastes and drops stay in
          the dialog: the portal bubbles React events to the tab, whose Ctrl+Enter runs the
          query and whose paste handler adds documents. */}
      {props.open && (
        <EditorBody
          {...props}
          modeRequest={mode}
          onModeApplied={onModeApplied}
          closeGuardRef={closeGuardRef}
        />
      )}
    </Dialog>
  )
}

function EditorBody({
  onOpenChange,
  kind,
  target,
  initialFilter,
  selection,
  scope,
  readOnly,
  typedConfirmation,
  maxTimeMS,
  onChanged,
  modeRequest,
  onModeApplied,
  closeGuardRef
}: BulkEditorDialogProps & {
  modeRequest: { mode: EditorMode; request: number }
  onModeApplied: (mode: EditorMode) => void
  closeGuardRef: RefObject<CloseGuard | null>
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const errorText = useOperationErrorText()
  const [state, dispatch] = useReducer(
    editorReducer,
    { kind, queryFilter: initialFilter, selection, scope, firstRowId: randomId() },
    initialEditorState
  )
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const [refresh, setRefresh] = useState(0)
  const [navigate, setNavigate] = useState<{ by: -1 | 1; request: number }>({
    by: 1,
    request: 0
  })
  const run = useBulkRun(onChanged)
  const busy = run.phase !== 'idle'

  // Closing with typed input asks first, as the document editor does; once the change ran
  // (or while it runs) there is nothing left to lose.
  const [initialState] = useState(state)
  const close = useCallback(() => onOpenChange(false), [onOpenChange])
  const discard = useDiscardChanges({
    dirty: !busy && run.outcome === null && hasUnsavedInput(initialState, state),
    close,
    title: t('discard.title'),
    message: t('discard.message'),
    confirmLabel: t('discard.confirm')
  })
  useRegisterCloseGuard(closeGuardRef, discard.guard)

  // The header's Builder | Code switch drives the reducer; the mode actually shown (a
  // refused switch to the builder stays on Code) goes back up to the switch.
  const lastRequest = useRef(modeRequest.request)
  useEffect(() => {
    if (modeRequest.request === lastRequest.current) return
    lastRequest.current = modeRequest.request
    dispatch({ type: 'setMode', mode: modeRequest.mode, newId: randomId })
  }, [modeRequest])
  useEffect(() => onModeApplied(state.mode), [state.mode, onModeApplied])

  const filterValidation = useMemo(() => parseShellField(state.filter, 'filter'), [state.filter])
  const change = useMemo(() => (kind === 'update' ? currentChange(state) : null), [kind, state])
  const changeValid = kind === 'delete' || (change?.ok ?? false)
  const batchSize = state.batched ? batchSizeOf(state.batchSize) : undefined
  const optionsValid = batchSize !== null
  const valid = filterValidation.ok && changeValid && optionsValid
  const updateText = change?.ok ? change.text : ''

  const count = useLiveCount(target, state.filter, filterValidation.ok && !busy, maxTimeMS)
  const previewInput: PreviewInput | null =
    filterValidation.ok && changeValid && !busy
      ? { kind, filter: state.filter, update: updateText, sampleOrder: state.sampleOrder }
      : null
  const preview = useAutoPreview(target, previewInput, refresh, maxTimeMS)
  const done = preview.status === 'done' ? preview : null
  const paths = useMemo(() => computedPaths(state), [state])

  const typedName = typedConfirmation ? target.collection : null
  const blocker = confirmBlocker({
    readOnly,
    busy: busy || run.outcome !== null,
    valid,
    previewKey: done?.key ?? null,
    currentKey: valid
      ? previewKey({
          kind,
          filter: state.filter,
          update: updateText,
          sampleOrder: state.sampleOrder
        })
      : null,
    matched: done?.response.matchedCount ?? 0,
    typedName,
    typed: state.typed
  })
  const matched = done?.response.matchedCount ?? (count.status === 'done' ? count.count : 0)
  // Sampled documents the server refuses the change for: confirming asks "Run anyway" first.
  const refused = done?.response.sampleErrors.length ?? 0
  const [armedKey, setArmedKey] = useState<string | null>(null)
  const askRunAnyway = needsRunAnyway(refused, done?.key ?? null, armedKey)
  const armed = refused > 0 && !askRunAnyway && blocker === null

  // The query that will run (filter + update, or filter for a delete), shown live.
  const shellCode = !filterValidation.ok
    ? null
    : kind === 'delete'
      ? bulkShellCode('delete', target.collection, state.filter)
      : change?.ok
        ? bulkShellCode('update', target.collection, state.filter, change.text)
        : null
  const openInShell = useCallback(
    (code: string) => {
      openShell({ connectionId: target.connectionId, database: target.database }, code)
      onOpenChange(false)
    },
    [onOpenChange, target.connectionId, target.database]
  )

  const confirm = (): void => {
    if (blocker !== null) return
    if (askRunAnyway) {
      setArmedKey(done?.key ?? null)
      return
    }
    void run.start({
      kind,
      target,
      filter: state.filter,
      update: updateText,
      ...(typedName !== null ? { confirmName: state.typed } : {}),
      ...(batchSize !== null && batchSize !== undefined ? { batchSize } : {}),
      backup: state.backup
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    event.stopPropagation()
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey) {
      event.preventDefault()
      setRefresh((value) => value + 1)
    } else if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      // Alt+← / Alt+→: previous / next previewed document, wherever the focus is.
      event.preventDefault()
      const by = event.key === 'ArrowLeft' ? -1 : 1
      setNavigate((current) => ({ by, request: current.request + 1 }))
    }
  }

  const blockerText: Partial<Record<ConfirmBlocker, string>> = {
    locked: t('status.locked'),
    invalid: t('status.invalid'),
    preview: t('status.preview'),
    stale: t('status.stale'),
    noMatch: t('status.noMatch'),
    typed: t('status.typed')
  }
  const total = done?.response.matchedCount ?? 0
  const progress = run.progress
  let status: React.ReactNode = null
  if (run.phase === 'backup') {
    status = (
      <InlineStatus tone="busy" role="status">
        {t('status.backup')}
      </InlineStatus>
    )
  } else if (run.phase === 'running') {
    status = (
      <div className="flex min-w-0 flex-1 items-center gap-3" role="status">
        <InlineStatus tone="busy">
          {progress
            ? t('status.progress', {
                done: progress.processed,
                total: Math.max(total, progress.processed)
              })
            : t('status.running')}
        </InlineStatus>
        {progress && total > 0 && (
          <div
            className="h-1.5 max-w-64 min-w-24 flex-1 overflow-hidden rounded-full bg-surface-muted"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width]"
              style={{ width: `${Math.min(100, (progress.processed / total) * 100)}%` }}
            />
          </div>
        )}
      </div>
    )
  } else if (run.error) {
    const text = errorText(run.error)
    status = (
      <InlineStatus tone="danger" role="alert">
        {text.detail ? `${text.title} ${text.detail}` : text.title}
      </InlineStatus>
    )
  } else if (armed) {
    status = (
      <InlineStatus tone="danger" role="alert">
        {kind === 'update'
          ? t('status.runAnywayUpdate', { count: refused })
          : t('status.runAnywayDelete', { count: refused })}
      </InlineStatus>
    )
  } else if (blocker !== null && blocker !== 'busy') {
    status = <span className="text-fg-muted">{blockerText[blocker]}</span>
  }

  // A refused change (duplicate key, validation rules): which index or rules, over the preview.
  const result = run.outcome ? (
    <RunResult outcome={run.outcome} kind={kind} />
  ) : run.error?.details ? (
    <section
      aria-label={t('result.label')}
      className="rounded-panel border border-danger bg-panel px-4 py-3"
    >
      <WriteErrorDetails details={run.error.details} />
    </section>
  ) : undefined

  return (
    <div
      className="contents"
      onKeyDown={onKeyDown}
      onPaste={(e) => e.stopPropagation()}
      onDrop={(e) => e.stopPropagation()}
    >
      <DialogForm onSubmit={confirm}>
        <div className="min-h-0 flex-1 overflow-auto border-b border-border min-[900px]:grid min-[900px]:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] min-[900px]:overflow-hidden">
          <div className="flex min-h-0 flex-col gap-8 overflow-auto px-5 py-5 min-[900px]:border-r min-[900px]:border-border">
            <FilterSection
              step={1}
              target={target}
              filter={state.filter}
              onFilterChange={(filter) => dispatch({ type: 'setFilter', filter })}
              validation={filterValidation}
              scope={state.scope}
              selectedCount={selection.length}
              onScopeChange={(next) => dispatch({ type: 'setScope', scope: next })}
              count={count}
              disabled={busy}
            />
            {kind === 'update' && change && (
              <ChangesSection
                step={2}
                state={state}
                dispatch={dispatch}
                change={change}
                target={target}
                touched={touched}
                onTouch={(rowId) =>
                  setTouched((current) =>
                    current.has(rowId) ? current : new Set([...current, rowId])
                  )
                }
              />
            )}
            <CodePanel
              code={shellCode}
              kind={kind === 'update' && change?.ok ? change.kind : null}
              onOpenInShell={openInShell}
            />
            <RunSection
              step={kind === 'update' ? 3 : 2}
              state={state}
              dispatch={dispatch}
              typedName={run.outcome ? null : typedName}
              disabled={busy}
            />
          </div>
          <PreviewPane
            kind={kind}
            preview={preview}
            ready={previewInput !== null}
            computedPaths={paths}
            sampleOrder={state.sampleOrder}
            onSampleOrderChange={(order) => dispatch({ type: 'setSampleOrder', order })}
            onRefresh={() => setRefresh((value) => value + 1)}
            result={result}
            navigate={navigate}
          />
        </div>
        <DialogFooter start={status ?? undefined}>
          {run.phase === 'done' ? (
            <Button variant="primary" onClick={() => onOpenChange(false)}>
              {t('editor.close')}
            </Button>
          ) : (
            <>
              {run.phase !== 'idle' ? (
                <Button variant="danger-outline" onClick={run.stop}>
                  <StopIcon className="size-3.5" />
                  {t('editor.stop')}
                </Button>
              ) : (
                <Button variant="subtle" onClick={discard.requestClose}>
                  {t('editor.cancel')}
                </Button>
              )}
              <Button type="submit" variant="danger" disabled={blocker !== null}>
                {armed
                  ? t('editor.runAnyway')
                  : kind === 'update'
                    ? t('editor.confirmUpdate', { count: matched })
                    : t('editor.confirmDelete', { count: matched })}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogForm>
      {discard.confirmDialog}
    </div>
  )
}
