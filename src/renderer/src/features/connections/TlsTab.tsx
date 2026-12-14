import { useTranslation } from 'react-i18next'
import type { TlsConfig } from '@shared/types/connection'
import { Switch } from '@renderer/components/ui/Switch'
import { FileField } from './FileField'
import { SecretField } from './SecretField'
import type { ConnectionTabProps } from './tab-props'

export function TlsTab({
  config,
  onChange,
  secrets,
  stored,
  onSecretChange
}: ConnectionTabProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const { tls } = config
  const set = (patch: Partial<TlsConfig>): void =>
    onChange((c) => ({ ...c, tls: { ...c.tls, ...patch } }))

  return (
    <div className="flex flex-col gap-4">
      <Switch
        checked={tls.enabled}
        onCheckedChange={(enabled) => set({ enabled })}
        label={t('tls.enabled')}
      />
      {tls.enabled && (
        <>
          <FileField
            label={t('tls.caFile')}
            kind="pem"
            value={tls.caFile}
            onChange={(caFile) => set({ caFile })}
          />
          <FileField
            label={t('tls.certificateFile')}
            kind="pem"
            value={tls.certificateFile}
            onChange={(certificateFile) => set({ certificateFile })}
          />
          <FileField
            label={t('tls.keyFile')}
            kind="pem"
            value={tls.keyFile}
            onChange={(keyFile) => set({ keyFile })}
          />
          <SecretField
            label={t('tls.keyPassphrase')}
            stored={stored.tlsKeyPassphrase}
            value={secrets.tlsKeyPassphrase}
            onChange={(value) => onSecretChange('tlsKeyPassphrase', value)}
          />
          <Switch
            checked={tls.allowInvalidCertificates}
            onCheckedChange={(allowInvalidCertificates) => set({ allowInvalidCertificates })}
            label={t('tls.allowInvalidCertificates')}
            description={t('tls.insecureHint')}
          />
          <Switch
            checked={tls.allowInvalidHostnames}
            onCheckedChange={(allowInvalidHostnames) => set({ allowInvalidHostnames })}
            label={t('tls.allowInvalidHostnames')}
            description={t('tls.insecureHint')}
          />
        </>
      )}
    </div>
  )
}
