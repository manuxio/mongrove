import { useTranslation } from 'react-i18next'
import { AWS_CREDENTIAL_SOURCES } from '@shared/connections/auth-mechanisms'
import { Field } from '@renderer/components/ui/Field'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { TextField } from '@renderer/components/ui/TextField'
import { useIsServerMode } from '@renderer/platform/mode'
import { SecretField } from '../SecretField'
import { AuthNote } from './AuthNote'
import type { AuthFieldsProps } from './auth-props'

/** AWS IAM: credentials from the environment, or an access key stored with the connection. */
export function AwsFields({
  config,
  errors,
  secrets,
  stored,
  onSecretChange,
  setAuth
}: AuthFieldsProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const serverMode = useIsServerMode()
  const { auth } = config
  const source = auth.aws?.source ?? 'environment'
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('auth.aws.source')}>
        {(ids) => (
          <SegmentedControl
            labelledBy={ids.labelId}
            value={source}
            onChange={(next) => setAuth({ aws: { source: next } })}
            options={AWS_CREDENTIAL_SOURCES.map((s) => ({
              value: s,
              label: t(`auth.aws.sources.${s}`)
            }))}
          />
        )}
      </Field>
      {source === 'accessKey' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label={t('auth.aws.accessKeyId')}
            value={auth.username ?? ''}
            onChange={(event) => setAuth({ username: event.target.value })}
            error={errors.username ? t(errors.username) : undefined}
            autoComplete="off"
            spellCheck={false}
            mono
          />
          <SecretField
            label={t('auth.aws.secretAccessKey')}
            stored={stored.password}
            value={secrets.password}
            onChange={(value) => onSecretChange('password', value)}
          />
          <SecretField
            label={t('auth.aws.sessionToken')}
            stored={stored.awsSessionToken}
            value={secrets.awsSessionToken}
            onChange={(value) => onSecretChange('awsSessionToken', value)}
          />
        </div>
      ) : (
        <AuthNote>
          {t(serverMode ? 'auth.aws.environmentHintServer' : 'auth.aws.environmentHint')}
        </AuthNote>
      )}
    </div>
  )
}
