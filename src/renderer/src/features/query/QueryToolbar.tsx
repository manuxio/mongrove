import { useId } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { Kbd } from '@renderer/components/ui/Kbd'
import { Select, type SelectOption } from '@renderer/components/ui/Select'
import { MENU_ITEM } from '@renderer/components/ui/menu'
import { SplitButton } from '@renderer/components/ui/SplitButton'
import { ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { PlayIcon, StopIcon } from '../results/icons'
import {
  SavedQueriesToolbarGroup,
  type SavedQueriesToolbarGroupProps
} from '../library/SavedQueriesToolbarGroup'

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
  /** Opens the index management of the collection (features/indexes.md). */
  onOpenIndexes?: () => void
  /** Opens the schema analysis of the collection (features/schema-analysis.md). */
  onOpenSchema?: () => void
  /** More items of the Run menu (bulk changes, features/bulk-changes.md). */
  extraRunMenu?: React.ReactNode
  /** Load / Save query, default query and history (features/saved-queries.md). */
  savedQueries?: SavedQueriesToolbarGroupProps
  /** "Open query in…" menu (features/aggregation-editor.md). */
  openIn?: React.ReactNode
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
  onTimeoutChange,
  onOpenIndexes,
  onOpenSchema,
  extraRunMenu,
  savedQueries,
  openIn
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
      <ToolbarGroup>
        <SplitButton
          onClick={onRun}
          disabled={!canRun}
          title={canRun ? t('toolbar.runTooltip') : t('toolbar.runInvalid')}
          menuLabel={t('toolbar.runMenu')}
          menu={
            <>
              <DropdownMenu.Item disabled={!canRun} onSelect={onRunCount} className={MENU_ITEM}>
                {t('toolbar.runCount')}
              </DropdownMenu.Item>
              {extraRunMenu}
            </>
          }
        >
          <PlayIcon className="size-3.5" />
          {t('toolbar.run')}
          <Kbd tone="inherit">{t('toolbar.runShortcut')}</Kbd>
        </SplitButton>
        {running && (
          <Button variant="danger-outline" onClick={onStop} title={t('toolbar.stopTooltip')}>
            <StopIcon className="size-3.5" />
            {t('toolbar.stop')}
          </Button>
        )}
      </ToolbarGroup>
      {(onOpenIndexes || onOpenSchema) && (
        <ToolbarGroup>
          {onOpenIndexes && (
            <Button
              variant="ghost"
              onClick={onOpenIndexes}
              title={t('indexes:toolbar.openTooltip')}
            >
              {t('indexes:toolbar.open')}
            </Button>
          )}
          {onOpenSchema && (
            <Button variant="ghost" onClick={onOpenSchema} title={t('insights:schema.openTooltip')}>
              {t('insights:collection.openSchema')}
            </Button>
          )}
        </ToolbarGroup>
      )}
      {savedQueries && <SavedQueriesToolbarGroup {...savedQueries} />}
      {openIn}

      <ToolbarSpacer />
      <ToolbarGroup className="gap-2">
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
          className="w-52"
        />
      </ToolbarGroup>
      <ToolbarGroup className="gap-2">
        <label htmlFor={timeoutId} className="text-fg-muted">
          {t('toolbar.timeout')}
        </label>
        <Input
          id={timeoutId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={timeoutMs}
          placeholder={t('toolbar.timeoutPlaceholder')}
          title={timeoutValid ? timeoutHint : t('toolbar.timeoutInvalid')}
          invalid={!timeoutValid}
          onChange={(event) => onTimeoutChange(event.target.value)}
          mono
          className="w-28"
        />
      </ToolbarGroup>
    </div>
  )
}
