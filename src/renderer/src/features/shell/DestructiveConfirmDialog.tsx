import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import type { PendingRun } from './use-shell-controller'

/**
 * Explicit confirmation before code with destructive calls runs (features/smartshell.md,
 * Safety rule 3): lists the calls, names the connection and the database, says the check
 * is best effort, and on connections with typed confirmation asks to type the database.
 */
export function DestructiveConfirmDialog({
  pending,
  connection,
  onFinish
}: {
  pending: PendingRun | null
  connection: SavedConnection | undefined
  onFinish: (confirmed: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation('shell')
  const calls = pending?.confirmation.calls ?? []
  const typed = pending?.confirmation.typed === true
  return (
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) onFinish(false)
      }}
      title={t('confirm.title')}
      message={
        <div className="flex flex-col gap-2">
          <p>
            {t('confirm.message', {
              count: calls.length,
              connection: connection?.config.name ?? '',
              database: pending?.database ?? ''
            })}
          </p>
          <ul className="flex flex-col gap-0.5 rounded-control border border-border bg-surface-muted px-3 py-2">
            {calls.map((call) => (
              <li key={`${call.name}:${call.line}`} className="flex justify-between gap-3">
                {/* Method and command names are code: not translated. */}
                <code className="font-mono text-danger">{call.name}</code>
                <span className="text-fg-muted">{t('confirm.line', { line: call.line })}</span>
              </li>
            ))}
          </ul>
          <p className="text-ui-sm text-fg-muted">{t('confirm.bestEffort')}</p>
        </div>
      }
      confirmLabel={t('confirm.run')}
      danger
      {...(typed && pending ? { typedConfirmation: pending.database } : {})}
      onConfirm={() => onFinish(true)}
    />
  )
}
