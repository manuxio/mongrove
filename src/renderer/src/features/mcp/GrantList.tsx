import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpGrantInfo } from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { useFormat } from '@renderer/lib/i18n'

/** OAuth clients the caller allowed, each with Revoke (after a confirmation). */
export function GrantList({ grants }: { grants: McpGrantInfo[] }): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const { formatDateTime } = useFormat()
  const [revoking, setRevoking] = useState<McpGrantInfo | null>(null)
  const date = (iso: string): string => formatDateTime(new Date(iso))

  if (grants.length === 0) return <p className="text-fg-muted">{t('grants.empty')}</p>
  return (
    <>
      <ul className="flex flex-col divide-y divide-border rounded-panel border border-border">
        {grants.map((grant) => (
          <li key={grant.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate font-medium text-fg">{grant.clientName}</span>
              <p className="text-ui-sm text-fg-muted">
                {[
                  t('grants.since', { date: date(grant.createdAt) }),
                  grant.lastUsedAt === null
                    ? t('grants.neverUsed')
                    : t('grants.lastUsed', { date: date(grant.lastUsedAt) })
                ].join(' · ')}
              </p>
            </div>
            <Button
              variant="danger-ghost"
              size="sm"
              aria-label={t('grants.revokeLabel', { name: grant.clientName })}
              onClick={() => setRevoking(grant)}
            >
              {t('revoke')}
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null)
        }}
        title={t('grants.revokeTitle')}
        message={t('grants.revokeMessage', { name: revoking?.clientName ?? '' })}
        confirmLabel={t('revoke')}
        danger
        onConfirm={async () => {
          if (revoking) await window.api.mcp.revokeGrant(revoking.id)
        }}
      />
    </>
  )
}
