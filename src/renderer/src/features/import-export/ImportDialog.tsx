import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DATA_FORMATS,
  collectionNameFromFileName,
  formatFromFileName,
  type DataFormat
} from '@shared/types/import-export'
import { Button } from '@renderer/components/ui/Button'
import { Dialog } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Select } from '@renderer/components/ui/Select'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { useIsServerMode } from '@renderer/platform/mode'
import { useAdminAccess, useTypedConfirmation } from '../database-admin/access'
import { useAdminErrorText } from '../database-admin/errors'
import type { ImportExportDialog } from './dialog-store'
import { ImportFileField } from './ImportFileField'
import { CsvImportOptions, ImportModeFields } from './ImportOptionsFields'
import { ImportPreview } from './ImportPreview'
import {
  buildImportRequest,
  importBlocker,
  initialImportDraft,
  withEntry,
  withPreviewEntries,
  type ChosenFile,
  type ImportDraft
} from './import-model'
import { useJobsStore } from './jobs-store'
import { ModeSwitch } from './ModeSwitch'

/**
 * Import a JSON / NDJSON / CSV / BSON file (or one of them in a zip) into a collection
 * (features/import-export.md).
 */
export function ImportDialog({
  dialog,
  onClose
}: {
  dialog: Extract<ImportExportDialog, { kind: 'import' }>
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const { init } = dialog
  const serverMode = useIsServerMode()
  const errorText = useAdminErrorText()
  const typedConfirmation = useTypedConfirmation(init.connectionId)
  const access = useAdminAccess(init.connectionId)
  const locked = init.tabReadOnly ?? access !== 'unlocked'
  const [draft, setDraft] = useState<ImportDraft>(() => initialImportDraft(init))
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const blocker = importBlocker(draft, { locked, typedConfirmation })

  const chooseFile = (file: ChosenFile | null): void => {
    setDraft((d) => {
      if (!file) return { ...d, file: null }
      const format = formatFromFileName(file.name) ?? d.format
      return {
        ...d,
        file,
        format,
        metadataFile: null,
        entry: null,
        entries: [],
        // A collection opened from the tree keeps its name.
        collection: init.collection ?? (collectionNameFromFileName(file.name) || d.collection),
        options: {
          ...d.options,
          delimiter: /\.tsv(\.gz)?$/i.test(file.name) ? '\t' : d.options.delimiter
        }
      }
    })
  }

  const run = async (): Promise<void> => {
    const request = buildImportRequest(init.connectionId, draft, typedConfirmation)
    if (!request || blocker || busy) return
    setBusy(true)
    setFailure(null)
    try {
      const { jobId } = await window.api.importExport.importData(request)
      useJobsStore.getState().started(jobId, false)
      onClose()
    } catch (error) {
      setFailure(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('import.title')}
      headerActions={<ModeSwitch dialog={dialog} />}
      size="lg"
      onSubmit={() => void run()}
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>
            {t('dialog.cancel')}
          </Button>
          <Button
            type="submit"
            variant={draft.options.mode === 'dropInsert' ? 'danger' : 'primary'}
            disabled={blocker !== null || busy}
          >
            {draft.options.mode === 'dropInsert' ? t('import.runDrop') : t('import.run')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <section aria-label={t('import.fileSection')} className="flex flex-col gap-3">
          <ImportFileField
            kind="data"
            label={serverMode ? t('file.upload') : t('file.choose')}
            file={draft.file}
            onChange={chooseFile}
          />
          {draft.entries.length > 1 && (
            <Select<string>
              label={t('import.zipEntry')}
              value={draft.entry ?? ''}
              onChange={(entry) => setDraft((d) => withEntry(d, entry))}
              options={[
                ...(draft.entry === null ? [{ value: '', label: t('import.zipEntryChoose') }] : []),
                ...draft.entries.map((entry) => ({ value: entry, label: entry }))
              ]}
            />
          )}
          <div className="grid grid-cols-3 gap-3">
            <Select<DataFormat>
              label={t('import.format')}
              value={draft.format}
              onChange={(format) => setDraft((d) => ({ ...d, format }))}
              options={DATA_FORMATS.map((format) => ({
                value: format,
                label: t(`format.names.${format}`)
              }))}
            />
            <TextField
              label={t('import.database')}
              value={draft.database}
              onChange={(e) => setDraft((d) => ({ ...d, database: e.target.value }))}
              mono
              spellCheck={false}
              autoComplete="off"
            />
            <TextField
              label={t('import.collection')}
              value={draft.collection}
              onChange={(e) => setDraft((d) => ({ ...d, collection: e.target.value }))}
              mono
              spellCheck={false}
              autoComplete="off"
            />
          </div>
        </section>
        {draft.format === 'csv' && <CsvImportOptions draft={draft} onChange={setDraft} />}
        {draft.format === 'bson' && (
          <section aria-label={t('import.bsonOptions')} className="flex flex-col gap-2">
            <Switch
              checked={draft.options.restoreIndexes}
              onCheckedChange={(restoreIndexes) =>
                setDraft((d) => ({ ...d, options: { ...d.options, restoreIndexes } }))
              }
              label={t('import.restoreIndexes')}
              description={serverMode ? t('import.metadataUpload') : t('import.metadataAuto')}
            />
            {draft.options.restoreIndexes && (
              <ImportFileField
                kind="metadata"
                label={serverMode ? t('file.uploadMetadata') : t('file.chooseMetadata')}
                file={draft.metadataFile}
                onChange={(metadataFile) => setDraft((d) => ({ ...d, metadataFile }))}
              />
            )}
          </section>
        )}
        <ImportModeFields draft={draft} onChange={setDraft} typedConfirmation={typedConfirmation} />
        <ImportPreview
          draft={draft}
          onFields={(response) => setDraft((d) => withPreviewEntries(d, response))}
        />
        {locked && (
          <InlineStatus tone="warning">
            {init.tabReadOnly !== undefined
              ? t('import.lockedTab')
              : access === 'noAccess'
                ? t('import.noAccess')
                : t('import.locked')}
          </InlineStatus>
        )}
        {failure && (
          <InlineStatus tone="danger" role="alert">
            {failure}
          </InlineStatus>
        )}
      </div>
    </Dialog>
  )
}
