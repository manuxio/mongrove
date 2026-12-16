import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ImportApplyResponse,
  ImportFormatHint,
  ImportPreview
} from '@shared/types/connection-transfer'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { ImportPreviewStep } from './ImportPreviewStep'
import { ImportSource } from './ImportSource'

export interface ImportDialogProps {
  /** null: closed. `studio3t` shows the Studio 3T explanation. */
  format: ImportFormatHint | null
  onClose: () => void
  /** Connections were imported or replaced (ids in preview order). */
  onImported: (connectionIds: string[]) => void
}

/** Import connections (features/connection-import-export.md): source → preview → result. */
export function ImportDialog({
  format,
  onClose,
  onImported
}: ImportDialogProps): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  return (
    <Dialog
      open={format !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t(format === 'studio3t' ? 'import.titleStudio3t' : 'import.title')}
      size="lg"
      layout="custom"
    >
      {format !== null && <ImportSteps format={format} onClose={onClose} onImported={onImported} />}
    </Dialog>
  )
}

function ImportSteps({
  format,
  onClose,
  onImported
}: {
  format: ImportFormatHint
  onClose: () => void
  onImported: (connectionIds: string[]) => void
}): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportApplyResponse | null>(null)

  if (result) {
    return (
      <>
        <DialogBody>
          <InlineStatus tone="success" role="status">
            {t('import.summary', {
              imported: result.imported,
              replaced: result.replaced,
              skipped: result.skipped
            })}
          </InlineStatus>
        </DialogBody>
        <DialogFooter>
          <Button variant="primary" onClick={onClose} autoFocus>
            {t('import.close')}
          </Button>
        </DialogFooter>
      </>
    )
  }
  if (preview) {
    return (
      <div className="flex h-[min(34rem,calc(100vh-10rem))] min-h-0 flex-col">
        <ImportPreviewStep
          preview={preview}
          onBack={() => setPreview(null)}
          onDone={(done) => {
            setResult(done)
            if (done.connectionIds.length > 0) onImported(done.connectionIds)
          }}
        />
      </div>
    )
  }
  return <ImportSource format={format} onPreview={setPreview} onCancel={onClose} />
}
