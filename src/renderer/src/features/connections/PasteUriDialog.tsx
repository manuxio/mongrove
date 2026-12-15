import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseConnectionUri } from '@shared/connections/uri'
import type { ConnectionConfig, ConnectionSecretsPatch } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { Dialog } from '@renderer/components/ui/Dialog'
import { secretsToPatch } from './draft'
import { useErrorText } from './error-text'

export interface PasteUriDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A valid URI was parsed: open the connection dialog pre-filled. */
  onParsed: (config: ConnectionConfig, secrets: ConnectionSecretsPatch) => void
}

/** "Paste URI": parses a mongodb:// or mongodb+srv:// connection string. */
export function PasteUriDialog({
  open,
  onOpenChange,
  onParsed
}: PasteUriDialogProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('pasteUri.title')} size="md">
      {open && <PasteUriForm onOpenChange={onOpenChange} onParsed={onParsed} />}
    </Dialog>
  )
}

function PasteUriForm({
  onOpenChange,
  onParsed
}: Omit<PasteUriDialogProps, 'open'>): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()
  const id = useId()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = (): void => {
    const result = parseConnectionUri(text.trim())
    if (!result.ok) {
      setError(errorText({ code: result.code, message: t('pasteUri.invalid') }))
      return
    }
    const config: ConnectionConfig = {
      ...result.config,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString()
    }
    onOpenChange(false)
    onParsed(config, secretsToPatch(result.secrets))
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <label htmlFor={id} className="text-fg-muted">
        {t('pasteUri.label')}
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setError(null)
        }}
        rows={4}
        spellCheck={false}
        autoFocus
        aria-invalid={error ? true : undefined}
        placeholder={t('pasteUri.placeholder')}
        className={`w-full resize-y rounded-md border bg-surface px-2.5 py-2 font-mono text-fg placeholder:text-fg-muted focus:border-focus focus:outline-none ${error ? 'border-danger' : 'border-border-strong'}`}
      />
      <p className="text-ui-sm break-words text-fg-muted">{t('pasteUri.hint')}</p>
      {error && (
        <p role="alert" className="break-words text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="subtle" onClick={() => onOpenChange(false)}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={text.trim() === ''}>
          {t('pasteUri.continue')}
        </Button>
      </div>
    </form>
  )
}
