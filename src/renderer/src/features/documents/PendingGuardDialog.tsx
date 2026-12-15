import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { commitPending, discardPending } from './actions'
import { useGuardStore, type GuardRequest } from './guard'
import { pendingCount } from './pending-changes'
import { useDocumentsTab } from './store'

/** *Commit / Discard / Cancel* before losing pending changes. Mounted once per window. */
export function PendingGuardDialog(): React.JSX.Element | null {
  const request = useGuardStore((s) => s.request)
  if (!request) return null
  return <GuardDialog key={request.tabId + request.reason} request={request} />
}

function GuardDialog({ request }: { request: GuardRequest }): React.JSX.Element {
  const { t } = useTranslation('documents')
  const count = pendingCount(useDocumentsTab(request.tabId).pending)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(0)

  const commit = async (): Promise<void> => {
    setBusy(true)
    const summary = await commitPending(request.tabId)
    setBusy(false)
    if (summary.failed === 0) request.resolve(true)
    else setFailed(summary.failed)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) request.resolve(false)
      }}
      title={t('guard.title')}
      size="sm"
      layout="custom"
    >
      <DialogBody>
        <div className="flex flex-col gap-4">
          <p className="break-words text-fg">{t(`guard.message.${request.reason}`, { count })}</p>
          {failed > 0 && (
            <InlineStatus tone="danger" role="alert">
              {t('guard.commitFailed', { count: failed })}
            </InlineStatus>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => request.resolve(false)} disabled={busy}>
          {t('guard.cancel')}
        </Button>
        <Button
          variant="danger-ghost"
          onClick={() => {
            discardPending(request.tabId)
            request.resolve(true)
          }}
          disabled={busy}
        >
          {t('guard.discard')}
        </Button>
        <Button variant="primary" onClick={() => void commit()} disabled={busy}>
          {t('guard.commit', { count })}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
