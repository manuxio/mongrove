import { useState } from 'react'
import { Popover } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { McpConnectionSettings } from '@shared/types/mcp'
import { Button } from '@renderer/components/ui/Button'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Input } from '@renderer/components/ui/Input'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { useErrorText } from '../connections/error-text'
import { Checkbox } from './Checkbox'
import {
  isValidDatabaseName,
  popoverDatabases,
  selectedCount,
  withDatabaseMode,
  withDatabases
} from './mcp-settings'

/**
 * Databases exposed on a connection: All (except admin, local and config unless ticked) or
 * Selected only, with the server's databases to tick and a field to add one by name.
 */
export function DatabasesPopover({
  connectionId,
  connectionName,
  settings,
  disabled,
  onChange
}: {
  connectionId: string
  connectionName: string
  settings: McpConnectionSettings
  disabled: boolean
  onChange: (settings: McpConnectionSettings) => void
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const [listed, setListed] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [typed, setTyped] = useState('')

  const load = (): void => {
    setLoading(true)
    setError(null)
    window.api.mcp
      .connectionDatabases(connectionId)
      .then(setListed, setError)
      .finally(() => setLoading(false))
  }

  const scope = settings.databases
  const label =
    scope.mode === 'all'
      ? t('admin.databases.all')
      : t('admin.databases.selectedCount', { count: selectedCount(settings) })
  const { user, system } = popoverDatabases(listed, settings)
  const systemTicked = system.every((name) => scope.names.includes(name))
  const typedName = typed.trim()
  const typedValid = isValidDatabaseName(typedName)

  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (open) load()
      }}
    >
      <Popover.Trigger asChild>
        <Button
          size="sm"
          disabled={disabled}
          aria-label={t('admin.databases.buttonLabel', { name: connectionName, value: label })}
        >
          {label}
          <ChevronDownIcon className="size-3.5 text-fg-muted" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 flex w-80 flex-col gap-3 rounded-panel border border-border bg-popover p-3 text-fg shadow-lg"
        >
          <p className="font-semibold">{t('admin.databases.title', { name: connectionName })}</p>
          <SegmentedControl
            size="sm"
            ariaLabel={t('admin.databases.mode')}
            value={scope.mode}
            onChange={(mode) => onChange(withDatabaseMode(settings, mode))}
            options={[
              { value: 'all', label: t('admin.databases.all') },
              { value: 'selected', label: t('admin.databases.selectedOnly') }
            ]}
          />
          <div className="flex max-h-60 flex-col overflow-auto">
            {loading && (
              <InlineStatus tone="busy" role="status">
                {t('admin.databases.loading')}
              </InlineStatus>
            )}
            {error !== null && (
              <InlineStatus tone="danger" role="alert">
                {t('admin.databases.loadError', { error: errorText(error) })}
              </InlineStatus>
            )}
            {scope.mode === 'selected' &&
              user.map((name) => (
                <Checkbox
                  key={name}
                  label={name}
                  mono
                  checked={scope.names.includes(name)}
                  onChange={(checked) => onChange(withDatabases(settings, [name], checked))}
                />
              ))}
            {scope.mode === 'all' && !loading && (
              <p className="py-1 text-ui-sm text-fg-muted">{t('admin.databases.allHint')}</p>
            )}
            <Checkbox
              label={system.join(', ')}
              mono
              checked={systemTicked}
              onChange={(checked) => onChange(withDatabases(settings, system, checked))}
              className="text-fg-muted"
            />
          </div>
          {scope.mode === 'selected' && (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (!typedValid) return
                onChange(withDatabases(settings, [typedName], true))
                setTyped('')
              }}
            >
              <Input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder={t('admin.databases.addPlaceholder')}
                aria-label={t('admin.databases.addLabel')}
                invalid={typedName !== '' && !typedValid}
                mono
                className="h-control-sm min-w-0 flex-1"
              />
              <Button type="submit" size="sm" disabled={!typedValid}>
                {t('admin.databases.add')}
              </Button>
            </form>
          )}
          <p className="text-ui-sm text-fg-muted">
            {scope.mode === 'selected'
              ? t('admin.databases.selectedHint')
              : t('admin.databases.allFooter')}
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
