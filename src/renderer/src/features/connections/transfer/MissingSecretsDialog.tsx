import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectionSecretsPatch, SavedConnection } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Input } from '@renderer/components/ui/Input'
import { useErrorText } from '../error-text'
import { useConnectionsStore } from '../store'
import { missingSecrets } from './missing-secrets'

export interface MissingSecretsDialogProps {
  /** null: closed. */
  connection: SavedConnection | null
  onCancel: () => void
  /** Saved (or skipped): connect now. */
  onConnect: (connectionId: string) => void
}

/**
 * Asks for the password (and SSH password) a connection needs but does not have, before the
 * first connection (imported connections never bring them). Saved encrypted, like in the
 * connection dialog.
 */
export function MissingSecretsDialog({
  connection,
  onCancel,
  onConnect
}: MissingSecretsDialogProps): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  return (
    <Dialog
      open={connection !== null}
      onOpenChange={(open) => !open && onCancel()}
      title={t('secrets.title', { name: connection?.config.name ?? '' })}
      size="sm"
      layout="custom"
    >
      {connection && (
        <SecretsForm
          key={connection.config.id}
          connection={connection}
          onCancel={onCancel}
          onConnect={onConnect}
        />
      )}
    </Dialog>
  )
}

function SecretsForm({
  connection,
  onCancel,
  onConnect
}: {
  connection: SavedConnection
  onCancel: () => void
  onConnect: (connectionId: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('connectionTransfer')
  const errorText = useErrorText()
  const missing = missingSecrets(connection)
  const [password, setPassword] = useState('')
  const [sshPassword, setSshPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { config } = connection

  const save = async (): Promise<void> => {
    const patch: ConnectionSecretsPatch = {}
    if (missing.password && password !== '') patch.password = password
    if (missing.sshPassword && sshPassword !== '') patch.sshPassword = sshPassword
    setBusy(true)
    setError(null)
    try {
      const saved = await window.api.connections.save({ config, secrets: patch })
      useConnectionsStore.getState().upsertSaved(saved)
      onConnect(config.id)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void save()}>
      <DialogBody>
        <div className="flex flex-col gap-3">
          <p className="break-words text-fg-muted">{t('secrets.intro')}</p>
          {missing.password && (
            <Field
              label={t(
                config.auth.mechanism === 'MONGODB-AWS'
                  ? 'secrets.awsSecretKey'
                  : 'secrets.password',
                { user: config.auth.username ?? '' }
              )}
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  type="password"
                  autoComplete="off"
                  autoFocus
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              )}
            </Field>
          )}
          {missing.sshPassword && (
            <Field label={t('secrets.sshPassword', { user: config.ssh.username })}>
              {(ids) => (
                <Input
                  id={ids.id}
                  type="password"
                  autoComplete="off"
                  autoFocus={!missing.password}
                  value={sshPassword}
                  onChange={(event) => setSshPassword(event.target.value)}
                />
              )}
            </Field>
          )}
          {error && (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          )}
        </div>
      </DialogBody>
      <DialogFooter
        start={
          <Button variant="ghost" onClick={() => onConnect(config.id)} disabled={busy}>
            {t('secrets.connectWithout')}
          </Button>
        }
      >
        <Button variant="subtle" onClick={onCancel} disabled={busy}>
          {t('secrets.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('secrets.saveAndConnect')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
