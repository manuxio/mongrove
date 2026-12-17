import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BulkKind } from '@shared/types/bulk'
import type { CollectionRef } from '@shared/types/explorer'
import { requestBulk } from '../bulk/bulk-store'
import type { DocumentViewHandlers } from '../results/document-view'
import { fromField } from '../results/document-view'
import {
  addFieldAfter,
  clearLastCommit,
  commitPending,
  deleteDocuments,
  discardPending,
  DocumentWriteError,
  dropPending,
  editValue,
  insertDocument,
  removeField,
  renameField,
  replaceDocument
} from './actions'
import type { AddFieldRequest } from './AddFieldDialog'
import type { ConflictChoice, ConflictKind } from './ConflictDialog'
import type { DocumentToolbarProps } from './DocumentToolbar'
import type { DocumentEditorMode } from './editor/DocumentEditorDialog'
import { pendingCount, type DocumentRecord } from './pending-changes'
import { clickDocument, selectAll, selectedIndexes, EMPTY_SELECTION } from './selection'
import { resultKeyAction } from './shortcuts'
import { selectionFor, setSelection, useDocumentsTab } from './store'
import { useWriteErrorText } from './WriteErrorDetails'
import {
  originalDocument,
  readDocument,
  shownDocument,
  usePageDocuments,
  type PageDocuments
} from './use-page-documents'

/** How long "N documents saved" stays after a commit (as the shell's "saved" notice). */
export const COMMIT_NOTICE_MS = 2500

export interface EditorState {
  mode: DocumentEditorMode
  /** Index in the page; null for Add. */
  index: number | null
  document: DocumentRecord
}

export interface DocumentEditingOptions {
  tabId: string
  target: CollectionRef
  /** The shown page (FindResult); the selection belongs to it. */
  result: unknown
  documents: readonly unknown[]
  readOnly: boolean
  /** The connection asks to type the collection name before deleting. */
  typedConfirmation: boolean
  /** Reads the shown page again (without the pending-changes question). */
  reload: () => void
}

/** Everything the Result tab needs to select, edit, delete and commit documents. */
export interface DocumentEditing {
  page: PageDocuments
  handlers: DocumentViewHandlers
  toolbar: DocumentToolbarProps
  /** Ctrl+N, Enter, Delete in the Result tab (toolbar and documents view). */
  onKeyDown: (event: React.KeyboardEvent) => void
  /** Delete was asked for in a locked tab: show how to unlock. */
  lockedHint: boolean
  dismissLockedHint: () => void
  editor: EditorState | null
  closeEditor: () => void
  saveEditor: (edited: Record<string, unknown>) => Promise<void>
  deleting: number[] | null
  setDeleting: (indexes: number[] | null) => void
  deleteIds: unknown[]
  confirmDelete: () => Promise<void>
  addField: AddFieldRequest | null
  closeAddField: () => void
  confirmAddField: (key: string, value: unknown) => void
  conflict: ConflictKind | null
  chooseConflict: (choice: ConflictChoice) => void
  discarding: boolean
  setDiscarding: (open: boolean) => void
}

function idOf(document: DocumentRecord | null): { present: boolean; id: unknown } {
  return document && '_id' in document
    ? { present: true, id: document['_id'] }
    : { present: false, id: undefined }
}

export function useDocumentEditing(options: DocumentEditingOptions): DocumentEditing {
  const { tabId, target, result, documents, readOnly, reload } = options
  const { t } = useTranslation(['documents', 'errors'])
  const writeErrorText = useWriteErrorText()
  const tabState = useDocumentsTab(tabId)
  const page = usePageDocuments(documents, tabState.pending)
  const selection = selectionFor(tabState, result)
  const selected = useMemo(
    () => selectedIndexes(selection, documents.length),
    [selection, documents.length]
  )
  const editable = !readOnly

  const [editor, setEditor] = useState<EditorState | null>(null)
  const [deleting, setDeleting] = useState<number[] | null>(null)
  const [addField, setAddField] = useState<AddFieldRequest | null>(null)
  const [conflict, setConflict] = useState<ConflictKind | null>(null)
  const conflictAnswer = useRef<((choice: ConflictChoice) => void) | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [lockedHint, setLockedHint] = useState(false)
  const dismissLockedHint = useCallback(() => setLockedHint(false), [])
  // Unlocking hides the hint.
  const [hintEditable, setHintEditable] = useState(editable)
  if (hintEditable !== editable) {
    setHintEditable(editable)
    setLockedHint(false)
  }

  const openDocument = useCallback(
    (index: number, mode: DocumentEditorMode) => {
      const document = shownDocument(page, index)
      if (document) setEditor({ mode, index, document })
    },
    [page]
  )

  const documentsForCopy = useCallback(
    (index: number): unknown[] =>
      selection.selected.has(index) ? selected.map((i) => page.shown[i]) : [page.shown[index]],
    [selection, selected, page]
  )

  const deletable = selected.filter((i) => idOf(readDocument(page, i)).present)
  const one = selected.length === 1 ? selected[0] : undefined
  // Bulk changes (features/bulk-changes.md): the selected `_id`s go to the editor, which
  // starts on them from the context menu and on the tab's filter from the toolbar.
  // "N documents saved" is a passing confirmation, like the other "saved" notices: it goes
  // away after a while. A partial commit stays while its failed documents are pending.
  const lastCommit = tabState.lastCommit
  useEffect(() => {
    if (!lastCommit || lastCommit.failed > 0) return
    const timer = window.setTimeout(() => clearLastCommit(tabId, lastCommit), COMMIT_NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [tabId, lastCommit])

  const bulk = (kind: BulkKind, onSelection: boolean): void => {
    clearLastCommit(tabId)
    const ids = deletable.map((i) => idOf(readDocument(page, i)).id)
    requestBulk({ tabId, kind, selection: ids, scope: onSelection ? 'selection' : 'filter' })
  }

  const actions = {
    add: () => setEditor({ mode: 'add', index: null, document: {} }),
    edit: () => one !== undefined && openDocument(one, 'edit'),
    view: () => one !== undefined && openDocument(one, 'view'),
    remove: () => {
      if (deletable.length === 0) return
      if (editable) setDeleting(deletable)
      else setLockedHint(true)
    }
  }

  const handlers: DocumentViewHandlers = {
    selected: selection.selected,
    onSelect: (index, modifiers) =>
      setSelection(tabId, result, clickDocument(selection, index, modifiers)),
    onSelectAll: () => setSelection(tabId, result, selectAll(documents.length)),
    editable,
    markers: (index) => page.markers[index],
    rootError: (index) => {
      const error = page.pending[index]?.error
      if (!error) return null
      return [t(error.code), error.message, writeErrorText(error.details)].filter(Boolean).join(' ')
    },
    onEditValue: (index, path, value) => {
      const original = readDocument(page, index)
      if (original && editable) editValue(tabId, target, original, index, path, value)
    },
    onOpenDocument: (index) => openDocument(index, editable ? 'edit' : 'view'),
    onRenameField: (index, path, newKey) => {
      const original = readDocument(page, index)
      if (original && editable) renameField(tabId, target, original, index, path, newKey)
    },
    onRemoveField: (index, path) => {
      const original = readDocument(page, index)
      if (original && editable) removeField(tabId, target, original, index, path)
    },
    onAddFieldAfter: (index, path) => {
      const document = shownDocument(page, index)
      if (document && editable) setAddField({ index, path, document })
    },
    deletableCount: deletable.length,
    onDelete: actions.remove,
    onBulk: (kind) => bulk(kind, true),
    documentsForCopy
  }

  const commit = async (): Promise<void> => {
    setCommitting(true)
    try {
      const summary = await commitPending(tabId)
      if (summary.saved > 0) reload()
    } finally {
      setCommitting(false)
    }
  }

  const toolbar: DocumentToolbarProps = {
    editable,
    selectedCount: selected.length,
    deletableCount: deletable.length,
    pendingCount: pendingCount(tabState.pending),
    lastCommit: tabState.lastCommit,
    committing,
    onAdd: actions.add,
    onEdit: actions.edit,
    onView: actions.view,
    onDelete: actions.remove,
    onBulk: (kind) => bulk(kind, false),
    onCommit: () => void commit(),
    onDiscard: () => {
      if (pendingCount(tabState.pending) > 1) setDiscarding(true)
      else discardPending(tabId)
    }
  }

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (fromField(event)) return
    const fromButton =
      event.target instanceof Element && event.target.closest('button, a, [role="button"]') !== null
    const action = resultKeyAction(event, {
      editable,
      oneSelected: one !== undefined,
      deletable: deletable.length,
      fromButton
    })
    if (action === null) return
    event.preventDefault()
    if (action === 'add') actions.add()
    else if (action === 'open' && one !== undefined) openDocument(one, editable ? 'edit' : 'view')
    else actions.remove()
  }

  const askConflict = (kind: ConflictKind): Promise<ConflictChoice> =>
    new Promise((resolve) => {
      conflictAnswer.current = resolve
      setConflict(kind)
    })

  const saveEditor = async (edited: Record<string, unknown>): Promise<void> => {
    if (!editor || editor.mode === 'view') return
    clearLastCommit(tabId)
    if (editor.mode === 'add' || editor.index === null) {
      await insertDocument(target, edited)
      reload()
      return
    }
    const index = editor.index
    const original = originalDocument(page, index)
    if (!original) return
    const key = page.keys[index]
    const keys = key === undefined ? [] : [key]
    const outcome = await replaceDocument(target, original, edited)
    if (outcome === 'conflict' || outcome === 'notFound') {
      const choice = await askConflict(outcome)
      if (choice === 'cancel') throw new DocumentWriteError('documents:conflict.notSaved', '')
      if (choice === 'overwrite') {
        const forced = await replaceDocument(target, original, edited, true)
        if (forced === 'notFound') {
          throw new DocumentWriteError('documents:conflict.deletedMessage', '')
        }
      }
    }
    dropPending(tabId, keys)
    reload()
  }

  const deleteIds = (deleting ?? []).map((i) => idOf(readDocument(page, i)).id)

  const confirmDelete = async (): Promise<void> => {
    if (!deleting) return
    clearLastCommit(tabId)
    const typed = options.typedConfirmation
    await deleteDocuments(target, deleteIds, typed ? target.collection : undefined)
    dropPending(
      tabId,
      deleting.map((i) => page.keys[i]).filter((k): k is string => k !== undefined)
    )
    setSelection(tabId, result, EMPTY_SELECTION)
    reload()
  }

  return {
    page,
    handlers,
    toolbar,
    onKeyDown,
    lockedHint,
    dismissLockedHint,
    editor,
    closeEditor: () => setEditor(null),
    saveEditor,
    deleting,
    setDeleting,
    deleteIds,
    confirmDelete,
    addField,
    closeAddField: () => setAddField(null),
    confirmAddField: (key, value) => {
      if (!addField) return
      const original = readDocument(page, addField.index)
      if (original) {
        addFieldAfter(tabId, target, original, addField.index, addField.path, key, value)
      }
      setAddField(null)
    },
    conflict,
    chooseConflict: (choice) => {
      setConflict(null)
      conflictAnswer.current?.(choice)
      conflictAnswer.current = null
    },
    discarding,
    setDiscarding
  }
}
