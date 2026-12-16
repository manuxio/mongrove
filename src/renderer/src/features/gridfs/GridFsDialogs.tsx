import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toIpc } from '@shared/bson-serialize'
import { GRIDFS_MAX_FILENAME_LENGTH, type BucketRef } from '@shared/types/gridfs'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Dialog } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { TextField } from '@renderer/components/ui/TextField'
import { toErrorInfo, useErrorText } from '../explorer/errors'
import type { GridFsFile } from './use-gridfs-files'

/** Names listed in the delete confirmation; the rest is counted. */
const LISTED_NAMES = 5

interface DeleteFilesDialogProps {
  /** The files to delete; null when closed. */
  files: readonly GridFsFile[] | null
  onClose: () => void
  bucket: BucketRef
  /** The connection asks for typed confirmation: the bucket name must be typed. */
  typedConfirmation: boolean
  onDeleted: () => void
}

/** *Delete 3 files from bucket fs?* with the first names. */
export function DeleteFilesDialog({
  files,
  onClose,
  bucket,
  typedConfirmation,
  onDeleted
}: DeleteFilesDialogProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const list = files ?? []
  const listed = list.slice(0, LISTED_NAMES)
  return (
    <ConfirmDialog
      open={files !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('delete.title', { count: list.length })}
      message={
        <div className="flex flex-col gap-2">
          <p>{t('delete.message', { count: list.length, bucket: bucket.bucket })}</p>
          <ul className="list-disc pl-5 break-all">
            {listed.map((file) => (
              <li key={file.key}>{file.filename === '' ? t('table.noName') : file.filename}</li>
            ))}
          </ul>
          {list.length > listed.length && (
            <p className="text-fg-muted">
              {t('delete.more', { count: list.length - listed.length })}
            </p>
          )}
        </div>
      }
      confirmLabel={t('delete.confirm', { count: list.length })}
      danger
      typedConfirmation={typedConfirmation ? bucket.bucket : undefined}
      onConfirm={async () => {
        await window.api.gridfs.delete({
          ...bucket,
          fileIds: list.map((file) => toIpc(file.id)),
          ...(typedConfirmation ? { confirmName: bucket.bucket } : {})
        })
        onDeleted()
      }}
    />
  )
}

interface RenameFileDialogProps {
  file: GridFsFile
  bucket: BucketRef
  onClose: () => void
  onRenamed: () => void
}

/** *Rename file*: a new file name (`GridFSBucket.rename`). */
export function RenameFileDialog({
  file,
  bucket,
  onClose,
  onRenamed
}: RenameFileDialogProps): React.JSX.Element {
  const { t } = useTranslation('gridfs')
  const errorText = useErrorText()
  const [filename, setFilename] = useState(file.filename)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const canSubmit =
    !busy &&
    filename.trim() !== '' &&
    filename !== file.filename &&
    filename.length <= GRIDFS_MAX_FILENAME_LENGTH

  const submit = async (): Promise<void> => {
    if (!canSubmit) return
    setBusy(true)
    setFailure(null)
    try {
      await window.api.gridfs.rename({ ...bucket, fileId: toIpc(file.id), filename })
      onRenamed()
      onClose()
    } catch (error) {
      setFailure(errorText(toErrorInfo(error)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('rename.title')}
      description={file.filename}
      size="sm"
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>
            {t('rename.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={!canSubmit}>
            {t('rename.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={t('rename.newName')}
          value={filename}
          onChange={(e) => setFilename(e.target.value)}
          maxLength={GRIDFS_MAX_FILENAME_LENGTH}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          mono
        />
        {failure && (
          <InlineStatus tone="danger" role="alert">
            {failure}
          </InlineStatus>
        )}
      </div>
    </Dialog>
  )
}
