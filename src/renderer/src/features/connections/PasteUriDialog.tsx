import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsServerMode } from '@renderer/platform/mode'
import { URI_ERROR_CODES, parseConnectionUri } from '@shared/connections/uri'
import type { ConnectionConfig, ConnectionSecretsPatch } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Textarea } from '@renderer/components/ui/Input'
import { secretsToPatch } from './draft'
import { useErrorText } from './error-text'
import { randomId } from '@renderer/lib/random-id'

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
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('pasteUri.title')}
      size="md"
      layout="custom"
    >
      {open && <PasteUriForm onOpenChange={onOpenChange} onParsed={onParsed} />}
    </Dialog>
  )
}

function PasteUriForm({
  onOpenChange,
  onParsed
}: Omit<PasteUriDialogProps, 'open'>): React.JSX.Element {
  const { t } = useTranslation('connections')
  const serverMode = useIsServerMode()
  const errorText = useErrorText()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = (): void => {
    const result = parseConnectionUri(text.trim())
    if (!result.ok) {
      if (result.code === URI_ERROR_CODES.unsupportedOption && result.detail) {
        const options = result.detail.split(', ')
        setError(
          t('pasteUri.unsupportedOptions', { count: options.length, options: result.detail })
        )
        return
      }
      setError(errorText({ code: result.code, message: t('pasteUri.invalid') }))
      return
    }
    const config: ConnectionConfig = {
      ...result.config,
      id: randomId(),
      createdAt: new Date().toISOString()
    }
    onOpenChange(false)
    onParsed(config, secretsToPatch(result.secrets))
  }

  return (
    <DialogForm onSubmit={submit}>
      <DialogBody>
        <div className="flex flex-col gap-3">
          <Field
            label={t('pasteUri.label')}
            hint={t(serverMode ? 'pasteUri.hintServer' : 'pasteUri.hint')}
          >
            {(ids) => (
              <Textarea
                id={ids.id}
                aria-describedby={ids.describedBy}
                value={text}
                onChange={(event) => {
                  setText(event.target.value)
                  setError(null)
                }}
                rows={4}
                spellCheck={false}
                autoFocus
                invalid={!!error}
                placeholder={t('pasteUri.placeholder')}
                mono
                className="resize-y"
              />
            )}
          </Field>
          {error && (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => onOpenChange(false)}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={text.trim() === ''}>
          {t('pasteUri.continue')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
