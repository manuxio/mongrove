import { useTranslation } from 'react-i18next'
import {
  OIDC_ENVIRONMENTS,
  OIDC_FLOWS,
  oidcNeedsTokenResource
} from '@shared/connections/auth-mechanisms'
import type { OidcOptions } from '@shared/types/connection'
import { Field } from '@renderer/components/ui/Field'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { Switch } from '@renderer/components/ui/Switch'
import { TextField } from '@renderer/components/ui/TextField'
import { useIsServerMode } from '@renderer/platform/mode'
import { AuthNote } from './AuthNote'
import type { AuthFieldsProps } from './auth-props'

/**
 * OIDC: a built-in workload environment (Azure, Google Cloud, Kubernetes) or, in the desktop
 * app only, the browser sign-in of a person.
 */
export function OidcFields({ config, errors, setAuth }: AuthFieldsProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const serverMode = useIsServerMode()
  const { auth } = config
  const oidc: OidcOptions = auth.oidc ?? { flow: serverMode ? 'machine' : 'browser' }
  const setOidc = (patch: Partial<OidcOptions>): void => setAuth({ oidc: { ...oidc, ...patch } })
  const flow = serverMode ? 'machine' : oidc.flow
  const environment = oidc.environment ?? 'azure'
  // Edits of the workload fields always store the machine flow (server mode shows only it).
  const setMachine = (patch: Partial<OidcOptions>): void =>
    setOidc({ flow: 'machine', environment, ...patch })

  return (
    <div className="flex flex-col gap-4">
      {!serverMode && (
        <Field label={t('auth.oidc.flow')}>
          {(ids) => (
            <SegmentedControl
              labelledBy={ids.labelId}
              value={flow}
              onChange={(next) =>
                setOidc(
                  next === 'machine'
                    ? { flow: next, environment: oidc.environment ?? 'azure' }
                    : { flow: next }
                )
              }
              options={OIDC_FLOWS.map((f) => ({ value: f, label: t(`auth.oidc.flows.${f}`) }))}
            />
          )}
        </Field>
      )}
      {flow === 'machine' ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label={t('auth.oidc.environment')}
              value={environment}
              onChange={(next) => setMachine({ environment: next })}
              options={OIDC_ENVIRONMENTS.map((e) => ({
                value: e,
                label: t(`auth.oidc.environments.${e}`)
              }))}
            />
            {oidcNeedsTokenResource(environment) && (
              <TextField
                label={t('auth.oidc.tokenResource')}
                hint={t('auth.oidc.tokenResourceHint')}
                value={oidc.tokenResource ?? ''}
                onChange={(event) => setMachine({ tokenResource: event.target.value })}
                error={errors.oidcTokenResource ? t(errors.oidcTokenResource) : undefined}
                spellCheck={false}
                mono
              />
            )}
            {environment === 'azure' && (
              <TextField
                label={t('auth.oidc.clientId')}
                hint={t('auth.oidc.clientIdHint')}
                value={auth.username ?? ''}
                onChange={(event) => setAuth({ username: event.target.value })}
                autoComplete="off"
                spellCheck={false}
                mono
              />
            )}
          </div>
          <AuthNote>
            {t(serverMode ? 'auth.oidc.environmentHintServer' : 'auth.oidc.environmentHint')}
          </AuthNote>
        </>
      ) : (
        <>
          <TextField
            className="max-w-md"
            label={t('auth.oidc.username')}
            hint={t('auth.oidc.usernameHint')}
            value={auth.username ?? ''}
            onChange={(event) => setAuth({ username: event.target.value })}
            autoComplete="off"
            spellCheck={false}
          />
          <Switch
            checked={oidc.trustedEndpoint === true}
            onCheckedChange={(trustedEndpoint) => setOidc({ trustedEndpoint })}
            label={t('auth.oidc.trustedEndpoint')}
            description={t('auth.oidc.trustedEndpointHint')}
          />
          <AuthNote>{t('auth.oidc.browserHint')}</AuthNote>
        </>
      )}
    </div>
  )
}
