import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileKind } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/Button'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'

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
