import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TrustedHostKey } from '@shared/types/ssh-host-keys'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useCanManageConnections } from '../../access/hooks'

type LoadState =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; keys: TrustedHostKey[] }

/**
 * Trusted SSH host keys (features/ssh-host-keys.md), in Settings › Connections: host, key
 * type, fingerprint and date, with Remove (server mode: admins only). A removed host is
 * asked about again on its next connection.
 */
export function TrustedHostKeys(): React.JSX.Element {
  const { t, i18n } = useTranslation('connections')
  const canRemove = useCanManageConnections()
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [removing, setRemoving] = useState<TrustedHostKey | null>(null)

  // Bumped after a removal to read the list again.
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let active = true
    window.api.sshHostKeys.list().then(
      (keys) => {
        if (active) setState({ status: 'ready', keys })
      },
      () => {
        if (active) setState({ status: 'failed' })
      }
    )
    return () => {
      active = false
    }
  }, [version])

  const date = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language]
  )

  if (state.status === 'loading') {
    return <InlineStatus tone="busy">{t('hostKeys.loading')}</InlineStatus>
  }
  if (state.status === 'failed') {
    return <InlineStatus tone="danger">{t('hostKeys.loadFailed')}</InlineStatus>
  }
  if (state.keys.length === 0) {
    return <p className="text-fg-muted">{t('hostKeys.empty')}</p>
  }

  return (
    <>
      <ul aria-label={t('hostKeys.title')} className="flex flex-col divide-y divide-border">
        {state.keys.map((key) => {
          const address = `${key.host}:${key.port}`
          const added = new Date(key.addedAt)
          return (
            <li key={address} className="flex min-w-0 items-start gap-3 py-2">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-mono break-all select-text">{address}</span>
                <span className="font-mono text-ui-sm break-all text-fg-muted select-text">
                  {key.keyType} {key.fingerprint}
                </span>
                {!Number.isNaN(added.getTime()) && (
                  <span className="text-ui-sm text-fg-muted">
                    {t('hostKeys.added', { date: date.format(added) })}
                  </span>
                )}
              </div>
              {canRemove && (
                <Button
                  variant="danger-ghost"
                  size="sm"
                  onClick={() => setRemoving(key)}
                  aria-label={t('hostKeys.removeLabel', { address })}
                >
                  {t('hostKeys.remove')}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={t('hostKeys.removeTitle')}
        message={t('hostKeys.removeMessage', {
          address: removing ? `${removing.host}:${removing.port}` : ''
        })}
        confirmLabel={t('hostKeys.remove')}
        danger
        onConfirm={async () => {
          if (!removing) return
          await window.api.sshHostKeys.remove({ host: removing.host, port: removing.port })
          setVersion((v) => v + 1)
        }}
      />
    </>
  )
}
