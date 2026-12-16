import { useTranslation } from 'react-i18next'
import type { CurrentOpEntry } from '@shared/types/server-status'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'

/**
 * Kill confirmation (`killOp`). On connections with typed confirmation the op id must be
 * typed; main checks it again.
 */
export function KillOpDialog({
  op,
  connectionId,
  typedConfirmation,
  onClose,
  onKilled
}: {
  op: CurrentOpEntry | null
  connectionId: string
  typedConfirmation: boolean
  onClose: () => void
  onKilled: () => void
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  return (
    <ConfirmDialog
      open={op !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('kill.title')}
      message={
        op ? (
          <div className="flex flex-col gap-2">
            <p>
              {t('kill.message', {
                opid: op.opidText,
                type: op.type,
                target: op.ns || t('indicators.none')
              })}
            </p>
            <p className="text-fg-muted">{t('kill.warning')}</p>
          </div>
        ) : null
      }
      confirmLabel={t('kill.confirm')}
      danger
      {...(typedConfirmation && op ? { typedConfirmation: op.opidText } : {})}
      onConfirm={async () => {
        if (!op) return
        await window.api.serverStatus.killOp({
          connectionId,
          opid: op.opid,
          ...(typedConfirmation ? { confirmName: op.opidText } : {})
        })
        onKilled()
      }}
    />
  )
}
