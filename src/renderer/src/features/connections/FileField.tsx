import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileKind } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/Button'

export interface FileFieldProps {
  label: string
  kind: FileKind
  value: string | undefined
  /** Empty text is reported as undefined. */
  onChange: (value: string | undefined) => void
  error?: string
}

/** A file path typed by hand or chosen with the native "Browse…" dialog. */
export function FileField({
  label,
  kind,
  value,
  onChange,
  error
}: FileFieldProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const id = useId()
  const errorId = `${id}-error`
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
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="break-words text-fg-muted">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={value ?? ''}
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
          className={`h-9 w-full min-w-0 flex-1 rounded-md border bg-surface px-2.5 font-mono text-fg focus:border-focus focus:outline-none ${error ? 'border-danger' : 'border-border-strong'}`}
        />
        <Button onClick={() => void browse()} disabled={browsing}>
          {t('file.browse')}
        </Button>
      </div>
      {error && (
        <p id={errorId} className="text-ui-sm break-words text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
