import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileKind } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useFormat } from '@renderer/lib/i18n'
import { useIsServerMode } from '@renderer/platform/mode'
import { UploadError, uploadImportFile, type UploadHandle } from '@renderer/platform/transfers'
import { ProgressBar } from './ProgressBar'
import { baseName, type ChosenFile } from './import-model'

const ACCEPT: Record<'data' | 'metadata', string> = {
  data: '.json,.ndjson,.jsonl,.csv,.tsv,.txt,.bson,.gz,.zip',
  metadata: '.json,.gz'
}

/**
 * Picks the file to import: a native open dialog on the desktop, an upload to the server
 * (with progress) in server mode.
 */
export function ImportFileField({
  kind,
  label,
  file,
  onChange
}: {
  kind: Extract<FileKind, 'data' | 'metadata'>
  /** Already translated. */
  label: string
  file: ChosenFile | null
  onChange: (file: ChosenFile | null) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const { formatBytes } = useFormat()
  const serverMode = useIsServerMode()
  const input = useRef<HTMLInputElement>(null)
  const upload = useRef<UploadHandle | null>(null)
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  // Closing the dialog stops an upload in progress.
  useEffect(() => () => upload.current?.abort(), [])

  const chooseDesktop = async (): Promise<void> => {
    const path = await window.api.dialog.openFile({ kind })
    if (path) onChange({ ref: { kind: 'path', path }, name: baseName(path) })
  }

  const uploadFile = (picked: File): void => {
    upload.current?.abort()
    setFailure(null)
    onChange(null)
    setProgress({ sent: 0, total: picked.size })
    const handle = uploadImportFile(picked, (sent, total) => setProgress({ sent, total }))
    upload.current = handle
    handle.done
      .then(({ id, size }) => {
        if (upload.current !== handle) return
        upload.current = null
        setProgress(null)
        onChange({ ref: { kind: 'upload', id }, name: picked.name, size })
      })
      .catch((error: unknown) => {
        if (upload.current !== handle) return
        upload.current = null
        setProgress(null)
        const status = error instanceof UploadError ? error.status : 0
        if (status === -1) return
        setFailure(status === 413 ? t('file.tooLarge') : t('file.uploadFailed'))
      })
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          onClick={() => (serverMode ? input.current?.click() : void chooseDesktop())}
          disabled={progress !== null}
        >
          {label}
        </Button>
        {serverMode && (
          <input
            ref={input}
            type="file"
            accept={ACCEPT[kind]}
            className="hidden"
            aria-hidden
            tabIndex={-1}
            onChange={(event) => {
              const picked = event.target.files?.[0]
              event.target.value = ''
              if (picked) uploadFile(picked)
            }}
          />
        )}
        {file ? (
          <span className="min-w-0 font-mono break-all">
            {file.size === undefined
              ? file.name
              : t('file.nameSize', { name: file.name, size: formatBytes(file.size) })}
          </span>
        ) : (
          progress === null && <span className="text-fg-muted">{t('file.none')}</span>
        )}
      </div>
      {progress && (
        <div className="flex items-center gap-3">
          <ProgressBar
            value={progress.total > 0 ? progress.sent / progress.total : null}
            label={t('file.uploading')}
            className="flex-1"
          />
          <span className="shrink-0 text-ui-sm text-fg-muted">
            {t('file.uploadProgress', {
              sent: formatBytes(progress.sent),
              total: formatBytes(progress.total)
            })}
          </span>
          <Button variant="subtle" size="sm" onClick={() => upload.current?.abort()}>
            {t('file.cancelUpload')}
          </Button>
        </div>
      )}
      {failure && (
        <InlineStatus tone="danger" role="alert">
          {failure}
        </InlineStatus>
      )}
    </div>
  )
}
