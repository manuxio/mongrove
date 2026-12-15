import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useFormat } from '@renderer/lib/i18n'
import { useErrorText } from '../connections/error-text'
import type { CredentialRow } from './admin-logic'
import { useMcpStore } from './store'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'
const CELL = 'px-3 py-1.5 align-middle'

/** Every personal token and OAuth grant of every user, with Revoke. */
export function McpCredentialsTable(): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const { formatDateTime } = useFormat()
  const rows = useMcpStore((state) => state.credentials)
  const error = useMcpStore((state) => state.credentialsError)
  const load = useMcpStore((state) => state.loadCredentials)
  const [revoking, setRevoking] = useState<CredentialRow | null>(null)

  useEffect(() => {
    void load()
    return window.api.mcp.onChanged(() => void load())
  }, [load])

  const date = (iso: string | null): string =>
    iso === null ? t('admin.credentials.never') : formatDateTime(new Date(iso))

  return (
    <div className="flex flex-col gap-2">
      {error !== null && (
        <InlineStatus tone="danger" role="alert">
          {t('admin.credentials.loadError', { error: errorText(error) })}
        </InlineStatus>
      )}
      {rows === null ? (
        error === null && (
          <InlineStatus tone="busy" role="status">
            {t('admin.credentials.loading')}
          </InlineStatus>
        )
      ) : rows.length === 0 ? (
        <p className="text-fg-muted">{t('admin.credentials.empty')}</p>
      ) : (
        <div className="max-h-80 max-w-full overflow-auto rounded-panel border border-border">
          <table className="w-full border-collapse">
            <thead className="sticky top-0 border-b border-border bg-surface-muted">
              <tr>
                <th scope="col" className={TH}>
                  {t('admin.credentials.user')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.credentials.kind')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.credentials.name')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.credentials.created')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.credentials.expires')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.credentials.lastUsed')}
                </th>
                <td className={TH} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={`${row.kind}:${row.id}`}
                  className="border-b border-border last:border-b-0"
                >
                  <td className={`${CELL} font-mono text-ui-sm`}>{row.sub}</td>
                  <td className={CELL}>
                    <Badge tone={row.kind === 'token' ? 'neutral' : 'accent'}>
                      {t(`admin.credentials.kinds.${row.kind}`)}
                    </Badge>
                  </td>
                  <td className={`${CELL} max-w-64 truncate`} title={row.name}>
                    {row.name}
                  </td>
                  <td className={`${CELL} whitespace-nowrap text-fg-muted`}>
                    {date(row.createdAt)}
                  </td>
                  <td className={`${CELL} whitespace-nowrap text-fg-muted`}>
                    {row.expiresAt === null ? t('admin.credentials.noExpiry') : date(row.expiresAt)}
                  </td>
                  <td className={`${CELL} whitespace-nowrap text-fg-muted`}>
                    {date(row.lastUsedAt)}
                  </td>
                  <td className={`${CELL} text-right`}>
                    <Button
                      variant="danger-ghost"
                      size="sm"
                      aria-label={t('admin.credentials.revokeLabel', {
                        name: row.name,
                        sub: row.sub
                      })}
                      onClick={() => setRevoking(row)}
                    >
                      {t('revoke')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null)
        }}
        title={t('admin.credentials.revokeTitle')}
        message={t('admin.credentials.revokeMessage', {
          name: revoking?.name ?? '',
          sub: revoking?.sub ?? ''
        })}
        confirmLabel={t('revoke')}
        danger
        onConfirm={async () => {
          if (!revoking) return
          await window.api.mcp.adminRevoke({ kind: revoking.kind, id: revoking.id })
          await load()
        }}
      />
    </div>
  )
}
