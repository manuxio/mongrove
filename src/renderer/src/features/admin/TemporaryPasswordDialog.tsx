import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { copyText } from '@renderer/lib/clipboard'

/**
 * A local account's one-time temporary password (features/local-auth.md), shown once with
 * Copy. The server keeps only its hash: closing the dialog loses it.
 */
export function TemporaryPasswordDialog({
  shown,
  onClose
}: {
  /** The password and who it is for; null = closed. */
  shown: { name: string; password: string } | null
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  return (
    <Dialog
      open={shown !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('local.temporaryTitle')}
      size="sm"
      layout="custom"
    >
      {shown && <TemporaryPasswordBody shown={shown} onClose={onClose} />}
    </Dialog>
  )
}

function TemporaryPasswordBody({
  shown,
  onClose
}: {
  shown: { name: string; password: string }
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')

  return (
    <>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <p className="text-fg">{t('local.temporaryMessage', { name: shown.name })}</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 rounded-control border border-border bg-surface-muted px-3 py-2 font-mono text-base break-all select-all">
              {shown.password}
            </code>
            <Button
              onClick={() => {
                copyText(shown.password).then(
                  () => setCopy('copied'),
                  () => setCopy('failed')
                )
              }}
            >
              {copy === 'copied' ? t('local.copied') : t('local.copy')}
            </Button>
          </div>
        </div>
      </DialogBody>
      <DialogFooter
        start={
          <div role="status" aria-live="polite" className="min-w-0 flex-1">
            {copy === 'failed' && (
              <InlineStatus tone="danger">{t('local.copyFailed')}</InlineStatus>
            )}
          </div>
        }
      >
        <Button variant="primary" onClick={onClose}>
          {t('local.done')}
        </Button>
      </DialogFooter>
    </>
  )
}
