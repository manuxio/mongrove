import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MAX_IMPORT_BYTES,
  type ImportFormatHint,
  type ImportPreview
} from '@shared/types/connection-transfer'
import { Button } from '@renderer/components/ui/Button'
import { DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Textarea } from '@renderer/components/ui/Input'
import { useIsServerMode } from '@renderer/platform/mode'
import { useErrorText } from '../error-text'

export interface ImportSourceProps {
  format: ImportFormatHint
  onPreview: (preview: ImportPreview) => void
  onCancel: () => void
}

/**
 * First step of the import: choose a file (desktop: native dialog in main; server mode: the
 * browser's picker, the page reads the file) or paste connection strings.
 */
export function ImportSource({
  format,
  onPreview,
  onCancel
}: ImportSourceProps): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  const errorText = useErrorText()
  const serverMode = useIsServerMode()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (load: () => Promise<ImportPreview | null>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const preview = await load()
      if (preview) onPreview(preview)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const chooseFile = (): void => {
    if (serverMode) input.current?.click()
    else void run(() => window.api.connectionTransfer.openImportFile({ format }))
  }

  const readPicked = (file: File): void => {
    if (file.size > MAX_IMPORT_BYTES) {
      setError(t('import.tooLarge'))
      return
    }
    void run(async () =>
      window.api.connectionTransfer.preview({
        text: await file.text(),
        fileName: file.name,
        format
      })
    )
  }

  return (
    <>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <p className="break-words text-fg-muted">
            {t(format === 'studio3t' ? 'import.introStudio3t' : 'import.intro')}
          </p>
          <div>
            <Button variant="primary" onClick={chooseFile} disabled={busy}>
              {busy ? t('import.reading') : t('import.chooseFile')}
            </Button>
            <input
              ref={input}
              type="file"
              hidden
              accept=".json,.txt,.uri,application/json,text/plain"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) readPicked(file)
              }}
            />
          </div>
          {format !== 'studio3t' && (
            <Field label={t('import.pasteLabel')} hint={t('import.pasteHint')}>
              {(ids) => (
                <Textarea
                  id={ids.id}
                  aria-describedby={ids.describedBy}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={6}
                  spellCheck={false}
                  placeholder={t('import.pastePlaceholder')}
                  mono
                  className="resize-y"
                />
              )}
            </Field>
          )}
          {error && (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={onCancel}>
          {t('import.cancel')}
        </Button>
        {format !== 'studio3t' && (
          <Button
            disabled={busy || text.trim() === ''}
            onClick={() =>
              void run(() => window.api.connectionTransfer.preview({ text, format: 'auto' }))
            }
          >
            {t('import.previewButton')}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}
