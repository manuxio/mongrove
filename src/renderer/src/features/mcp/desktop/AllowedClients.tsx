import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpDesktopClient } from '@shared/types/mcp'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { useFormat } from '@renderer/lib/i18n'
import { Section } from '../Section'
import { useMcpDesktopStore } from './desktop-store'

/** Clients the user allowed, with their last call and Revoke (mockup 17, right column). */
export function AllowedClients({
  clients,
  connected
}: {
  clients: McpDesktopClient[]
  connected: string[]
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const { formatDateTime } = useFormat()
  const revokeClient = useMcpDesktopStore((state) => state.revokeClient)
  const [revoking, setRevoking] = useState<string | null>(null)

  return (
    <Section title={t('desktop.clients.title')}>
      {clients.length === 0 ? (
        <p className="text-fg-muted">{t('desktop.clients.empty')}</p>
      ) : (
        <ul className="flex flex-col rounded-panel border border-border">
          {clients.map((client) => (
            <li
              key={client.name}
              className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-fg" title={client.name}>
                    {client.name}
                  </span>
                  {connected.includes(client.name) && (
                    <Badge tone="success">{t('desktop.clients.connected')}</Badge>
                  )}
                </span>
                <span className="text-ui-sm text-fg-muted">
                  {client.lastSeenAt
                    ? t('desktop.clients.lastCall', {
                        date: formatDateTime(new Date(client.lastSeenAt), {
                          dateStyle: 'medium',
                          timeStyle: 'short'
                        })
                      })
                    : t('desktop.clients.neverCalled')}
                </span>
              </div>
              <Button
                size="sm"
                variant="danger-outline"
                aria-label={t('desktop.clients.revokeLabel', { name: client.name })}
                onClick={() => setRevoking(client.name)}
              >
                {t('revoke')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-ui-sm text-fg-muted">{t('desktop.clients.approvalHint')}</p>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null)
        }}
        title={t('desktop.clients.revokeTitle')}
        message={t('desktop.clients.revokeMessage', { name: revoking ?? '' })}
        confirmLabel={t('revoke')}
        danger
        onConfirm={async () => {
          if (revoking) await revokeClient(revoking)
        }}
      />
    </Section>
  )
}
