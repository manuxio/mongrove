import { useTranslation } from 'react-i18next'
import { useIsServerMode } from '@renderer/platform/mode'
import type { SshAuthMethod, SshConfig } from '@shared/types/connection'
import { Field } from '@renderer/components/ui/Field'
import { LockIcon } from '@renderer/components/ui/icons'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { FileField } from './FileField'
import { parsePort } from './port'
import { SecretField } from './SecretField'
import type { ConnectionTabProps } from './tab-props'

const METHODS: readonly SshAuthMethod[] = ['password', 'privateKey']

export function SshTab({
  config,
  onChange,
  errors,
  secrets,
  stored,
  onSecretChange
}: ConnectionTabProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const serverMode = useIsServerMode()
  const { ssh } = config
  const set = (patch: Partial<SshConfig>): void =>
    onChange((c) => ({ ...c, ssh: { ...c.ssh, ...patch } }))
  const err = (key: string | undefined): string | undefined => (key ? t(key) : undefined)

  return (
    <div className="flex flex-col gap-4">
      <Switch
        checked={ssh.enabled}
        onCheckedChange={(enabled) => set({ enabled })}
        label={t('ssh.enabled')}
      />
      {ssh.enabled && (
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-2">
              <TextField
                className="flex-1"
                label={t('ssh.host')}
                value={ssh.host}
                onChange={(event) => set({ host: event.target.value })}
                error={err(errors.sshHost)}
                spellCheck={false}
                mono
              />
              <TextField
                className="w-24"
                label={t('general.port')}
                inputMode="numeric"
                value={Number.isNaN(ssh.port) ? '' : String(ssh.port)}
                onChange={(event) => set({ port: parsePort(event.target.value) })}
                error={err(errors.sshPort)}
                mono
              />
            </div>
            <TextField
              label={t('ssh.username')}
              value={ssh.username}
              onChange={(event) => set({ username: event.target.value })}
              error={err(errors.sshUsername)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="flex flex-col gap-4">
            <Field label={t('ssh.authMethod')}>
              {(ids) => (
                <SegmentedControl
                  labelledBy={ids.labelId}
                  value={ssh.auth}
                  onChange={(auth) => set({ auth })}
                  options={METHODS.map((m) => ({ value: m, label: t(`ssh.methods.${m}`) }))}
                />
              )}
            </Field>
            {ssh.auth === 'privateKey' ? (
              <>
                <FileField
                  label={t('ssh.privateKeyFile')}
                  kind="sshKey"
                  value={ssh.privateKeyFile}
                  onChange={(privateKeyFile) => set({ privateKeyFile })}
                  error={err(errors.sshKeyFile)}
                />
                <SecretField
                  label={t('ssh.passphrase')}
                  stored={stored.sshPassphrase}
                  value={secrets.sshPassphrase}
                  onChange={(value) => onSecretChange('sshPassphrase', value)}
                />
              </>
            ) : (
              <SecretField
                label={t('ssh.password')}
                stored={stored.sshPassword}
                value={secrets.sshPassword}
                onChange={(value) => onSecretChange('sshPassword', value)}
              />
            )}
          </div>
        </div>
      )}
      <p className="flex items-start gap-2 rounded-md border border-border bg-surface-muted px-3 py-2.5 break-words text-fg-muted">
        <LockIcon className="mt-0.5 shrink-0" />
        <span>{t(serverMode ? 'ssh.noteServer' : 'ssh.note')}</span>
      </p>
    </div>
  )
}
