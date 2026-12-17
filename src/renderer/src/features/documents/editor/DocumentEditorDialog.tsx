/**
 * The document editor (features/document-editing.md, mockup 10): Fields / JSON / Changes.
 *
 * The edited document (`draft`) is the single source of truth. The Fields tab edits it value
 * by value (invalid texts stay in their inputs and are counted as problems); the JSON tab
 * parses its text on every change and replaces the draft when the text is valid. Leaving the
 * JSON tab with errors, or the Fields tab for JSON with invalid fields, is refused.
 */
import { useMemo, useState } from 'react'
import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { cx } from '@renderer/components/ui/cx'
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DIALOG_TAB,
  DIALOG_TAB_LIST
} from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { EnvironmentBadge } from '@renderer/features/connections/EnvironmentBadge'
import { useErrorText } from '@renderer/features/connections/error-text'
import { writeDetailsOf } from '@shared/documents/write-error-summary'
import type { WriteErrorDetails as WriteErrorDetailsValue } from '@shared/types/write-errors'
import { WriteErrorDetails } from '../WriteErrorDetails'
import { BSON_TYPE_NAMES, bsonTypeOf, compactValue } from '@renderer/features/results/bson-types'
import { fieldPathText } from '@shared/documents/copy-format'
import { diffDocuments } from '@shared/documents/diff'
import { documentToText, textToDocument } from '@shared/documents/json-text'
import {
  getAtPath,
  isPathPrefix,
  removeAtPath,
  renameAtPath,
  setAtPath,
  type DocumentPath
} from '@shared/documents/paths'
import type { Environment } from '@shared/types/connection'
import { ChangesList } from './ChangesList'
import {
  MAX_DOCUMENT_BYTES,
  addField,
  addTarget,
  bsonSize,
  canSave,
  changeStatuses,
  dropPrefix,
  flattenRows,
  idChanged,
  movePrefix,
  pathFromId,
  pathId,
  summarize,
  type DocumentEditorMode
} from './editor-model'
import { FieldsGrid } from './FieldsGrid'
import { pasteIntoDocument } from '../paste/editor-paste'
import { isTextField } from '../paste/paste-events'
import { PlusIcon } from './icons'
import { JsonTab } from './JsonTab'

export type { DocumentEditorMode } from './editor-model'

export interface DocumentEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: DocumentEditorMode
  /** Shown in the header with the `_id`. */
  database: string
  collection: string
  environment: Environment
  /** The document as read (decoded BSON values); `{}` for `add`. */
  document: Record<string, unknown>
  /**
   * Saves the edited document (insert for `add`, guarded replace for `edit`). May reject
   * with an IPC error, shown in the dialog footer; the dialog closes when it resolves.
   */
  onSave: (edited: Record<string, unknown>) => Promise<void>
}

/** Text of the JSON tab when adding a document. */
const ADD_TEMPLATE = '{\n  \n}'

type EditorTab = 'fields' | 'json' | 'changes'

export function DocumentEditorDialog(props: DocumentEditorDialogProps): React.JSX.Element | null {
  // Mounted only while open, so every opening starts from the document as given.
  return props.open ? <EditorDialog {...props} /> : null
}

function EditorDialog({
  onOpenChange,
  mode,
  database,
  collection,
  environment,
  document: original,
  onSave
}: DocumentEditorDialogProps): React.JSX.Element {
  const { t, i18n } = useTranslation('documentEditor')
  const errorText = useErrorText()
  const readOnly = mode === 'view'

  const [draft, setDraft] = useState<Record<string, unknown>>(original)
  const [tab, setTab] = useState<EditorTab>(mode === 'add' ? 'json' : 'fields')
  const [jsonText, setJsonText] = useState(() =>
    mode === 'add' ? ADD_TEMPLATE : documentToText(original)
  )
  /** The draft the JSON text was made from (or parsed into). */
  const [jsonDraft, setJsonDraft] = useState<Record<string, unknown>>(original)
  /** Numeric types of plain numbers in the JSON text follow this document. */
  const [jsonBase, setJsonBase] = useState<Record<string, unknown>>(original)
  const [jsonError, setJsonError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [valueErrors, setValueErrors] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [keyErrors, setKeyErrors] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [tabMessage, setTabMessage] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveDetails, setSaveDetails] = useState<WriteErrorDetailsValue | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  /** Outcome of the last paste into the Fields tab. */
  const [pasteNote, setPasteNote] = useState<{ ok: boolean; text: string } | null>(null)

  const changes = useMemo(() => diffDocuments(original, draft), [original, draft])
  const statuses = useMemo(() => changeStatuses(changes), [changes])
  const rows = useMemo(() => flattenRows(draft, expanded), [draft, expanded])
  const size = useMemo(() => bsonSize(draft), [draft])
  const summary = summarize(changes)

  const sizeProblem =
    size === null
      ? t('notSerializable')
      : size > MAX_DOCUMENT_BYTES
        ? t('tooLarge', { size })
        : null
  const problemCount =
    valueErrors.size + keyErrors.size + (jsonError ? 1 : 0) + (sizeProblem ? 1 : 0)
  const dirty = changes.length > 0 || valueErrors.size + keyErrors.size > 0 || jsonError !== null

  // ----- closing ----------------------------------------------------------------------------

  const requestClose = (): void => {
    if (!readOnly && !busy && dirty) setConfirmDiscard(true)
    else if (!busy) onOpenChange(false)
  }

  // ----- tabs -------------------------------------------------------------------------------

  const switchTab = (next: EditorTab): void => {
    if (next === tab) return
    if (tab === 'json' && jsonError) {
      setTabMessage(t('json.fixJson'))
      return
    }
    if (next === 'json' && valueErrors.size + keyErrors.size > 0) {
      setTabMessage(t('fields.fixFields'))
      return
    }
    setTabMessage(null)
    setPasteNote(null)
    setEditingKeyId(null)
    if (next === 'json' && draft !== jsonDraft) {
      setJsonText(documentToText(draft))
      setJsonDraft(draft)
      setJsonBase(draft)
      setJsonError(null)
    }
    setTab(next)
  }

  // ----- JSON -------------------------------------------------------------------------------

  const changeJson = (text: string): void => {
    setJsonText(text)
    setTabMessage(null)
    const result = textToDocument(text, jsonBase)
    if (!result.ok) {
      const message = i18n.exists(result.code)
        ? t(result.code, result.values ?? {})
        : t('json.invalid')
      setJsonError(
        result.position
          ? t('json.errorAt', {
              line: result.position.line,
              column: result.position.column,
              message
            })
          : message
      )
      return
    }
    if (mode === 'edit' && idChanged(original, result.document)) {
      setJsonError(t('json.idChanged'))
      return
    }
    setJsonError(null)
    setDraft(result.document)
    setJsonDraft(result.document)
  }

  // ----- fields -----------------------------------------------------------------------------

  const updateDraft = (next: Record<string, unknown>): void => {
    setDraft(next)
    setSaveError(null)
  }

  const setMapEntry = (
    set: (update: (map: ReadonlyMap<string, string>) => ReadonlyMap<string, string>) => void,
    path: DocumentPath,
    error: string | null
  ): void => {
    set((map) => {
      const id = pathId(path)
      if (error === null && !map.has(id)) return map
      const next = new Map(map)
      if (error === null) next.delete(id)
      else next.set(id, error)
      return next
    })
  }

  const removeField = (path: DocumentPath): void => {
    const parentPath = path.slice(0, -1)
    const parentIsArray = Array.isArray(getAtPath(draft, parentPath))
    // Array elements are renumbered: forget the state of the whole array.
    const scope = parentIsArray ? parentPath : path
    updateDraft(removeAtPath(draft, path))
    setValueErrors((map) => dropPrefix(map, scope))
    setKeyErrors((map) => dropPrefix(map, scope))
    if (selectedId && isPathPrefix(scope, pathFromId(selectedId))) setSelectedId(null)
    setEditingKeyId(null)
  }

  const renameField = (path: DocumentPath, newKey: string): void => {
    let next: Record<string, unknown>
    try {
      next = renameAtPath(draft, path, newKey)
    } catch {
      return // checked by the key editor; nothing to do if it raced
    }
    const newPath = [...path.slice(0, -1), newKey]
    updateDraft(next)
    setExpanded((ids) => movePrefix(ids, path, newPath))
    setValueErrors((map) => dropPrefix(map, path))
    setKeyErrors((map) => dropPrefix(map, path))
    if (selectedId && isPathPrefix(path, pathFromId(selectedId))) setSelectedId(pathId(newPath))
  }

  const toggle = (path: DocumentPath): void => {
    const id = pathId(path)
    setExpanded((ids) => {
      const next = new Set(ids)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectedPath = selectedId ? pathFromId(selectedId) : null
  const target = addTarget(draft, selectedPath, expanded)
  const addsElement = target.length > 0 && Array.isArray(getAtPath(draft, target))

  const add = (): void => {
    const { document: next, path } = addField(draft, target, t('fields.newFieldKey'))
    updateDraft(next)
    setSelectedId(pathId(path))
    setEditingKeyId(addsElement ? null : pathId(path))
  }

  // ----- paste ------------------------------------------------------------------------------

  /** Ctrl+V in the Fields tab (outside a field): adds or replaces the pasted fields. */
  const pasteFields = (event: React.ClipboardEvent): void => {
    if (readOnly || isTextField(event.target)) return
    const text = event.clipboardData.getData('text/plain')
    if (text.trim() === '') return
    event.preventDefault()
    const result = pasteIntoDocument(draft, text, mode === 'edit')
    if (!result.ok) {
      const message =
        result.reason === 'notOne'
          ? t('paste:editor.notOne')
          : t('paste:editor.invalid', {
              message: t('paste:errorAt', {
                ...result.error.position,
                message: i18n.exists(result.error.code)
                  ? t(result.error.code, result.error.values ?? {})
                  : t('errors:query.invalidValue')
              })
            })
      setPasteNote({ ok: false, text: message })
      return
    }
    updateDraft(result.document)
    for (const key of result.keys) {
      setValueErrors((map) => dropPrefix(map, [key]))
      setKeyErrors((map) => dropPrefix(map, [key]))
    }
    setPasteNote({
      ok: true,
      text: [
        t('paste:editor.pasted', { count: result.keys.length }),
        result.idKept ? t('paste:editor.idKept') : null
      ]
        .filter(Boolean)
        .join(' ')
    })
  }

  // ----- save -------------------------------------------------------------------------------

  const save = async (): Promise<void> => {
    if (!canSave({ mode, changeCount: changes.length, problemCount, busy })) return
    setBusy(true)
    setSaveError(null)
    setSaveDetails(undefined)
    try {
      await onSave(draft)
      onOpenChange(false)
    } catch (error) {
      setSaveError(errorText(error))
      setSaveDetails(writeDetailsOf(error))
    } finally {
      setBusy(false)
    }
  }

  // ----- header and footer ------------------------------------------------------------------

  const namespace = `${database}.${collection}`
  const id = original._id ?? draft._id
  const description =
    mode === 'add' && id === undefined
      ? namespace
      : t('location', { namespace, id: id === undefined ? '' : compactValue(id) })

  const typeChange = summary.typeChange
  const summaryText =
    mode === 'view'
      ? t('footer.readOnly')
      : [
          t('footer.summary', { count: summary.count }),
          typeChange
            ? t('footer.typeChange', {
                path: fieldPathText(typeChange.path),
                before: BSON_TYPE_NAMES[bsonTypeOf(typeChange.before)],
                after: BSON_TYPE_NAMES[bsonTypeOf(typeChange.after)]
              })
            : null
        ]
          .filter(Boolean)
          .join(' · ')

  return (
    <>
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) requestClose()
        }}
        title={t(`title.${mode}`)}
        description={description}
        headerActions={<EnvironmentBadge environment={environment} />}
        closeLabel={readOnly ? t('footer.close') : t('footer.cancel')}
        size="full"
        layout="custom"
      >
        <Tabs.Root
          value={tab}
          onValueChange={(next) => {
            if (next === 'fields' || next === 'json' || next === 'changes') switchTab(next)
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border pr-3">
            <Tabs.List
              aria-label={t('tabs.label')}
              className={cx(DIALOG_TAB_LIST, 'flex-1 border-b-0')}
            >
              <Tabs.Trigger value="fields" className={DIALOG_TAB}>
                {t('tabs.fields')}
              </Tabs.Trigger>
              <Tabs.Trigger value="json" className={DIALOG_TAB}>
                {t('tabs.json')}
              </Tabs.Trigger>
              <Tabs.Trigger value="changes" className={DIALOG_TAB}>
                {t('tabs.changes', { count: changes.length })}
              </Tabs.Trigger>
            </Tabs.List>
            {!readOnly && tab === 'fields' && (
              <Button size="sm" onClick={add}>
                <PlusIcon aria-hidden="true" />
                {addsElement ? t('fields.addElement') : t('fields.add')}
              </Button>
            )}
          </div>
          {tabMessage && (
            <InlineStatus tone="danger" role="alert" className="shrink-0 px-5 pt-3">
              {tabMessage}
            </InlineStatus>
          )}
          {pasteNote && (
            <InlineStatus
              tone={pasteNote.ok ? 'success' : 'danger'}
              role={pasteNote.ok ? 'status' : 'alert'}
              className="shrink-0 px-5 pt-3"
            >
              {pasteNote.text}
            </InlineStatus>
          )}
          <DialogBody flush>
            <Tabs.Content
              value="fields"
              forceMount
              onPaste={pasteFields}
              className="min-h-0 flex-1 overflow-auto focus-visible:outline-none data-[state=inactive]:hidden"
            >
              <FieldsGrid
                mode={mode}
                document={draft}
                rows={rows}
                statuses={statuses}
                selectedId={selectedId}
                editingKeyId={editingKeyId}
                onSelect={(path) => setSelectedId(pathId(path))}
                onToggle={toggle}
                onEditKey={(path) => setEditingKeyId(path ? pathId(path) : null)}
                onRename={renameField}
                onKeyError={(path, error) => setMapEntry(setKeyErrors, path, error)}
                onValueChange={(path, value) => updateDraft(setAtPath(draft, path, value))}
                onValueError={(path, error) => setMapEntry(setValueErrors, path, error)}
                onRemove={removeField}
              />
            </Tabs.Content>
            <Tabs.Content
              value="json"
              className="flex min-h-0 flex-1 flex-col focus-visible:outline-none"
            >
              <JsonTab
                text={jsonText}
                onChange={changeJson}
                error={jsonError}
                readOnly={readOnly}
                autoFocus={mode === 'add'}
              />
            </Tabs.Content>
            <Tabs.Content
              value="changes"
              className="min-h-0 flex-1 overflow-auto focus-visible:outline-none"
            >
              <ChangesList changes={changes} />
            </Tabs.Content>
          </DialogBody>
        </Tabs.Root>
        <DialogFooter
          start={
            <div className="flex min-w-0 flex-col gap-1">
              <span
                className={cx(
                  'text-ui-sm break-words',
                  summary.count > 0 && !readOnly ? 'text-warning' : 'text-fg-muted'
                )}
              >
                {summaryText}
              </span>
              {!readOnly && problemCount > 0 && (
                <InlineStatus tone="danger">
                  {sizeProblem ?? t('footer.problems', { count: problemCount })}
                </InlineStatus>
              )}
              {saveError && (
                <InlineStatus tone="danger" role="alert">
                  {saveError}
                </InlineStatus>
              )}
              {saveError && <WriteErrorDetails details={saveDetails} className="pl-5" />}
            </div>
          }
        >
          {readOnly ? (
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              {t('footer.close')}
            </Button>
          ) : (
            <>
              <Button variant="subtle" onClick={requestClose} disabled={busy}>
                {t('footer.cancel')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => switchTab('changes')}
                disabled={changes.length === 0 || tab === 'changes'}
              >
                {t('footer.review')}
              </Button>
              <Button
                variant="primary"
                onClick={() => void save()}
                disabled={!canSave({ mode, changeCount: changes.length, problemCount, busy })}
              >
                {busy ? t('footer.saving') : t('footer.save')}
              </Button>
            </>
          )}
        </DialogFooter>
      </Dialog>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={t('discard.title')}
        message={t('discard.message')}
        confirmLabel={t('discard.confirm')}
        danger
        onConfirm={() => onOpenChange(false)}
      />
    </>
  )
}
