import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpTokenInfo } from '@shared/types/mcp'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { useFormat } from '@renderer/lib/i18n'
import { useConnectionsStore } from '../connections/store'
import { isExpired } from './mcp-settings'

/** Badges of a token: read only, connection restriction, expired. */
export function TokenBadges({
  token,
  now
}: {
  token: McpTokenInfo
  now: number
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const connections = useConnectionsStore((state) => state.saved)
  const names = (token.connectionIds ?? []).map(
    (id) => connections.find((c) => c.config.id === id)?.config.name ?? id
  )
  return (
    <>
      {isExpired(token.expiresAt, now) && <Badge tone="danger">{t('tokens.expired')}</Badge>}
      {token.readOnly && <Badge tone="accent">{t('tokens.readOnlyBadge')}</Badge>}
      {token.connectionIds === null ? (
        <Badge>{t('tokens.allConnectionsBadge')}</Badge>
      ) : (
        <Badge title={names.join(', ')}>
          {t('tokens.someConnections', { count: token.connectionIds.length })}
        </Badge>
      )}
    </>
  )
}

/** The caller's personal tokens, each with Revoke (after a confirmation). */
export function TokenList({ tokens }: { tokens: McpTokenInfo[] }): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const { formatDateTime } = useFormat()
  const [revoking, setRevoking] = useState<McpTokenInfo | null>(null)
  const [now] = useState(() => Date.now())
  const date = (iso: string): string => formatDateTime(new Date(iso))

  if (tokens.length === 0) return <p className="text-fg-muted">{t('tokens.empty')}</p>
  return (
    <>
      <ul className="flex flex-col divide-y divide-border rounded-panel border border-border">
        {tokens.map((token) => (
          <li key={token.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="truncate font-medium text-fg">{token.name}</span>
                <span className="font-mono text-ui-sm text-fg-muted">…{token.hint}</span>
                <TokenBadges token={token} now={now} />
              </div>
              <p className="text-ui-sm text-fg-muted">
                {[
                  t('tokens.created', { date: date(token.createdAt) }),
                  t(isExpired(token.expiresAt, now) ? 'tokens.expiredOn' : 'tokens.expires', {
                    date: date(token.expiresAt)
                  }),
                  token.lastUsedAt === null
                    ? t('tokens.neverUsed')
                    : token.lastUsedBy
                      ? t('tokens.lastUsedBy', {
                          date: date(token.lastUsedAt),
                          client: token.lastUsedBy
                        })
                      : t('tokens.lastUsed', { date: date(token.lastUsedAt) })
                ].join(' · ')}
              </p>
            </div>
            <Button
              variant="danger-ghost"
              size="sm"
              aria-label={t('tokens.revokeLabel', { name: token.name })}
              onClick={() => setRevoking(token)}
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
        title={t('tokens.revokeTitle')}
        message={t('tokens.revokeMessage', { name: revoking?.name ?? '' })}
        confirmLabel={t('revoke')}
        danger
        onConfirm={async () => {
          if (revoking) await window.api.mcp.revokeToken(revoking.id)
        }}
      />
    </>
  )
}
