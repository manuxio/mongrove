import { useTranslation } from 'react-i18next'
import { DEFAULT_MONGO_PORT } from '@shared/connections/defaults'
import type { HostPort } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { TextField } from '@renderer/components/ui/TextField'
import type { ValidationErrors } from './draft'
import { parsePort } from './port'
import { FieldError } from '@renderer/components/ui/Field'

export interface HostListEditorProps {
  hosts: HostPort[]
  onChange: (hosts: HostPort[]) => void
  errors: ValidationErrors
}

/** Seed list of a replica set: one host + port row per member. */
export function HostListEditor({
  hosts,
  onChange,
  errors
}: HostListEditorProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const update = (index: number, patch: Partial<HostPort>): void =>
    onChange(hosts.map((hp, i) => (i === index ? { ...hp, ...patch } : hp)))

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 break-words text-fg-muted">{t('general.members')}</legend>
      {hosts.map((hp, index) => {
        const hostError = errors[`host.${index}`]
        const portError = errors[`port.${index}`]
        return (
          <div key={index} className="flex items-end gap-2">
            <TextField
              className="flex-1"
              label={t('general.memberHost', { index: index + 1 })}
              value={hp.host}
              onChange={(event) => update(index, { host: event.target.value })}
              error={hostError ? t(hostError) : undefined}
              spellCheck={false}
              mono
            />
            <TextField
              className="w-28"
              label={t('general.port')}
              inputMode="numeric"
              value={Number.isNaN(hp.port) ? '' : String(hp.port)}
              onChange={(event) => update(index, { port: parsePort(event.target.value) })}
              error={portError ? t(portError) : undefined}
              mono
            />
            <IconButton
              label={t('general.removeMember', { index: index + 1 })}
              onClick={() => onChange(hosts.filter((_, i) => i !== index))}
              disabled={hosts.length <= 1}
              className={hostError || portError ? 'mb-6' : undefined}
            >
              <svg
                width="1em"
                height="1em"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M5 12h14" />
              </svg>
            </IconButton>
          </div>
        )
      })}
      {errors.hosts && <FieldError>{t(errors.hosts)}</FieldError>}
      <div>
        <Button
          size="sm"
          onClick={() => onChange([...hosts, { host: '', port: DEFAULT_MONGO_PORT }])}
        >
          {t('general.addMember')}
        </Button>
      </div>
    </fieldset>
  )
}
