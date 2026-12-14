import { useId } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { Kbd } from '@renderer/components/ui/Kbd'
import { Select, type SelectOption } from '@renderer/components/ui/Select'
import { ChevronDownIcon, PlayIcon, StopIcon } from '../results/icons'

const DEFAULT_READ_PREFERENCE = 'default'
type ReadPreferenceChoice = ReadPreferenceMode | typeof DEFAULT_READ_PREFERENCE

interface QueryToolbarProps {
  canRun: boolean
  running: boolean
  onRun: () => void
  onRunCount: () => void
  onStop: () => void
  readPreference: ReadPreferenceMode | null
  connectionReadPreference: ReadPreferenceMode
  onReadPreferenceChange: (mode: ReadPreferenceMode | null) => void
  timeoutMs: string
  connectionTimeoutMs: number | undefined
  timeoutValid: boolean
  onTimeoutChange: (value: string) => void
}

/** Run (+ Run count), Stop, read preference and timeout of the tab (§4, §16). */
export function QueryToolbar({
  canRun,
  running,
  onRun,
  onRunCount,
  onStop,
  readPreference,
  connectionReadPreference,
  onReadPreferenceChange,
  timeoutMs,
  connectionTimeoutMs,
  timeoutValid,
  onTimeoutChange
}: QueryToolbarProps): React.JSX.Element {
  const { t } = useTranslation('query')
  const timeoutId = useId()

  // Read preference modes are MongoDB names: not translated.
  const readPreferenceOptions: SelectOption<ReadPreferenceChoice>[] = [
    {
      value: DEFAULT_READ_PREFERENCE,
      label: t('toolbar.readPreferenceDefault', { mode: connectionReadPreference })
    },
    ...READ_PREFERENCE_MODES.map((mode) => ({ value: mode, label: mode }))
  ]
  const timeoutHint = connectionTimeoutMs
    ? t('toolbar.timeoutDefault', { ms: connectionTimeoutMs })
    : t('toolbar.timeoutNone')

  return (
    <div
      role="toolbar"
      aria-label={t('toolbar.label')}
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
    >
      <div className="flex items-stretch">
        <Button
          variant="primary"
          onClick={onRun}
          disabled={!canRun}
          title={canRun ? t('toolbar.runTooltip') : t('toolbar.runInvalid')}
          className="rounded-r-none"
        >
          <PlayIcon className="size-3.5" />
          {t('toolbar.run')}
          <span className="opacity-80">
            <Kbd>{t('toolbar.runShortcut')}</Kbd>
          </span>
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              variant="primary"
              aria-label={t('toolbar.runMenu')}
              title={t('toolbar.runMenu')}
              className="rounded-l-none border-l border-l-accent-fg/30 px-2"
            >
              <ChevronDownIcon className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="start"
              sideOffset={4}
              className="z-50 min-w-40 rounded-md border border-border bg-surface p-1 shadow-lg"
            >
              <DropdownMenu.Item
                disabled={!canRun}
                onSelect={onRunCount}
                className="flex cursor-default items-center rounded px-2 py-1.5 text-fg outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-hover"
              >
                {t('toolbar.runCount')}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      {running && (
        <Button variant="secondary" onClick={onStop} title={t('toolbar.stopTooltip')}>
          <StopIcon className="size-3.5 text-danger" />
          {t('toolbar.stop')}
        </Button>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="text-fg-muted" aria-hidden="true">
            {t('toolbar.readPreference')}
          </span>
          <Select<ReadPreferenceChoice>
            ariaLabel={t('toolbar.readPreference')}
            value={readPreference ?? DEFAULT_READ_PREFERENCE}
            onChange={(choice) =>
              onReadPreferenceChange(choice === DEFAULT_READ_PREFERENCE ? null : choice)
            }
            options={readPreferenceOptions}
            className="w-56"
          />
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={timeoutId} className="text-fg-muted">
            {t('toolbar.timeout')}
          </label>
          <input
            id={timeoutId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={timeoutMs}
            placeholder={t('toolbar.timeoutPlaceholder')}
            title={timeoutValid ? timeoutHint : t('toolbar.timeoutInvalid')}
            aria-invalid={timeoutValid ? undefined : true}
            onChange={(event) => onTimeoutChange(event.target.value)}
            className={`h-9 w-28 rounded-md border bg-surface px-2.5 font-mono text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-focus focus:outline-none ${
              timeoutValid ? 'border-border-strong' : 'border-danger'
            }`}
          />
        </div>
      </div>
    </div>
  )
}
