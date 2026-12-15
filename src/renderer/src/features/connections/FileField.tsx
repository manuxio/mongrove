import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileKind } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/Button'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { useIsServerMode } from '@renderer/platform/mode'
import { useErrorText } from './error-text'
import { isUploadRef, MAX_UPLOAD_BYTES, readFileBase64, uploadKindFor } from './upload'

export interface FileFieldProps {
  label: string
  kind: FileKind
  value: string | undefined
  /** Empty text is reported as undefined. */
  onChange: (value: string | undefined) => void
  error?: string
}

/**
 * A file for TLS or SSH. Desktop: a path typed by hand or chosen with the native
 * "Browse…" dialog. Server mode: the file is uploaded and the field keeps its `upload:` ref.
 */
export function FileField(props: FileFieldProps): React.JSX.Element {
  const serverMode = useIsServerMode()
  return serverMode ? <UploadFileField {...props} /> : <PathFileField {...props} />
}

function PathFileField({ label, kind, value, onChange, error }: FileFieldProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const [browsing, setBrowsing] = useState(false)

  const browse = async (): Promise<void> => {
    setBrowsing(true)
    try {
      const path = await window.api.dialog.openFile({ kind })
      if (path) onChange(path)
    } finally {
      setBrowsing(false)
    }
  }

  return (
    <Field label={label} error={error}>
      {(ids) => (
        <div className="flex gap-2">
          <Input
            id={ids.id}
            value={value ?? ''}
            spellCheck={false}
            invalid={!!error}
            aria-describedby={ids.describedBy}
            onChange={(event) =>
              onChange(event.target.value === '' ? undefined : event.target.value)
            }
            mono
            className="flex-1"
          />
          <Button onClick={() => void browse()} disabled={browsing}>
            {t('file.browse')}
          </Button>
        </div>
      )}
    </Field>
  )
}

function UploadFileField({
  label,
  kind,
  value,
  onChange,
  error
}: FileFieldProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  // Name of the file uploaded in this dialog (a stored ref only says "Uploaded file").
  const [uploaded, setUploaded] = useState<{ ref: string; name: string } | null>(null)

  const shown = !value
    ? ''
    : uploaded?.ref === value
      ? uploaded.name
      : isUploadRef(value)
        ? t('file.uploaded')
        : value

  const upload = async (file: File): Promise<void> => {
    setUploadError(null)
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError(t('file.tooLarge'))
      return
    }
    setUploading(true)
    try {
      const contentBase64 = await readFileBase64(file)
      const { ref } = await window.api.admin.uploadFile({
        kind: uploadKindFor(kind),
        name: file.name,
        contentBase64
      })
      setUploaded({ ref, name: file.name })
      onChange(ref)
    } catch (err) {
      setUploadError(errorText(err))
    } finally {
      setUploading(false)
    }
  }

  const shownError = uploadError ?? error
  return (
    <Field label={label} error={shownError}>
      {(ids) => (
        <div className="flex gap-2">
          <Input
            id={ids.id}
            value={shown}
            readOnly
            placeholder={t('file.noFile')}
            invalid={!!shownError}
            aria-describedby={ids.describedBy}
            mono={!!value}
            className="flex-1"
          />
          <input
            ref={input}
            type="file"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void upload(file)
            }}
          />
          <Button onClick={() => input.current?.click()} disabled={uploading}>
            {uploading ? t('file.uploading') : t('file.upload')}
          </Button>
          {value && (
            <Button variant="subtle" onClick={() => onChange(undefined)} disabled={uploading}>
              {t('file.clear')}
            </Button>
          )}
        </div>
      )}
    </Field>
  )
}
