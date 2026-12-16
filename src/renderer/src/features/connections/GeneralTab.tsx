import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsServerMode } from '@renderer/platform/mode'
import { DEFAULT_MONGO_PORT } from '@shared/connections/defaults'
import type { ConnectionKind } from '@shared/types/connection'
import { Field } from '@renderer/components/ui/Field'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { TextField } from '@renderer/components/ui/TextField'
import { HostListEditor } from './HostListEditor'
import { parsePort } from './port'
import { useConnectionsStore } from './store'
import type { ConnectionTabProps } from './tab-props'

const KINDS: readonly ConnectionKind[] = ['direct', 'replicaSet', 'uri']

export function GeneralTab({ config, onChange, errors }: ConnectionTabProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const serverMode = useIsServerMode()
  const groupsId = useId()
  const saved = useConnectionsStore((state) => state.saved)
  const groups = useMemo(
    () => [...new Set(saved.map((c) => c.config.group).filter((g): g is string => !!g))].sort(),
    [saved]
  )
  const err = (key: string | undefined): string | undefined => (key ? t(key) : undefined)
  const first = config.hosts[0] ?? { host: '', port: DEFAULT_MONGO_PORT }

  return (
    <div className="flex flex-col gap-4">
      <TextField
        label={t('general.name')}
        value={config.name}
        onChange={(event) => onChange((c) => ({ ...c, name: event.target.value }))}
        error={err(errors.name)}
        autoFocus
      />
      <Field label={t('general.kind')}>
        {(ids) => (
          <SegmentedControl
            labelledBy={ids.labelId}
            value={config.kind}
            onChange={(kind) =>
              onChange((c) => ({
                ...c,
                kind,
                hosts: c.hosts.length > 0 ? c.hosts : [{ host: '', port: DEFAULT_MONGO_PORT }]
              }))
            }
            options={KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
          />
        )}
      </Field>

      {config.kind === 'direct' && (
        <div className="flex items-start gap-2">
          <TextField
            className="flex-1"
            label={t('general.host')}
            value={first.host}
            onChange={(event) =>
              onChange((c) => ({ ...c, hosts: [{ ...first, host: event.target.value }] }))
            }
            error={err(errors['host.0'] ?? errors.hosts)}
            spellCheck={false}
            mono
          />
          <TextField
            className="w-28"
            label={t('general.port')}
            inputMode="numeric"
            value={Number.isNaN(first.port) ? '' : String(first.port)}
            onChange={(event) =>
              onChange((c) => ({
                ...c,
                hosts: [{ ...first, port: parsePort(event.target.value) }]
              }))
            }
            error={err(errors['port.0'])}
            mono
          />
        </div>
      )}

      {config.kind === 'replicaSet' && (
        <>
          <HostListEditor
            hosts={config.hosts}
            onChange={(hosts) => onChange((c) => ({ ...c, hosts }))}
            errors={errors}
          />
          <TextField
            label={t('general.replicaSetName')}
            value={config.replicaSetName ?? ''}
            onChange={(event) => onChange((c) => ({ ...c, replicaSetName: event.target.value }))}
            error={err(errors.replicaSetName)}
            spellCheck={false}
            mono
          />
        </>
      )}

      {config.kind === 'uri' && (
        <TextField
          label={t('general.uri')}
          hint={t(serverMode ? 'general.uriHintServer' : 'general.uriHint')}
          value={config.uri ?? ''}
          onChange={(event) => onChange((c) => ({ ...c, uri: event.target.value }))}
          error={err(errors.uri)}
          spellCheck={false}
          autoComplete="off"
          mono
        />
      )}

      <TextField
        label={t('general.group')}
        hint={t('general.groupHint')}
        list={groupsId}
        value={config.group ?? ''}
        onChange={(event) => onChange((c) => ({ ...c, group: event.target.value }))}
      />
      <datalist id={groupsId}>
        {groups.map((group) => (
          <option key={group} value={group} />
        ))}
      </datalist>
    </div>
  )
}
