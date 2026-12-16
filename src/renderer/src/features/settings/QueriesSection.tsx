import { useId } from 'react'
import { Switch as RadixSwitch } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import {
  PAGE_SIZES,
  QUERY_TIMEOUTS_MS,
  type Settings,
  type SettingsPatch
} from '@shared/types/settings'
import { COPY_FORMATS } from '@shared/types/documents'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { RowSelect } from './RowSelect'
import { SettingRow, SettingsSection } from './SettingRow'
import { HistoryLimitSetting } from '../history/HistoryLimitSetting'

interface SectionProps {
  settings: Settings
  update: (patch: SettingsPatch) => void
}

/**
 * Defaults of new query tabs (results view, page size, timeout, background count) and the
 * text format of copied documents.
 */
export function QueriesSection({ settings, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  const { query } = settings
  const switchTextId = useId()

  const timeoutLabel = (ms: number): string => {
    if (ms === 0) return t('query.timeout.none')
    const seconds = ms / 1000
    return seconds <= 60
      ? t('query.timeout.seconds', { count: seconds })
      : t('query.timeout.minutes', { count: seconds / 60 })
  }

  return (
    <SettingsSection title={t('nav.queries')}>
      <SettingRow label={t('query.defaultView.label')} hint={t('query.defaultView.hint')}>
        {() => (
          <SegmentedControl
            ariaLabel={t('query.defaultView.label')}
            value={query.defaultView}
            onChange={(defaultView) => update({ query: { defaultView } })}
            options={[
              { value: 'tree', label: t('query.defaultView.tree') },
              { value: 'table', label: t('query.defaultView.table') }
            ]}
          />
        )}
      </SettingRow>
      <SettingRow label={t('query.pageSize.label')}>
        {(a11y) => (
          <RowSelect
            value={String(query.pageSize)}
            onChange={(value) => {
              const pageSize = PAGE_SIZES.find((size) => String(size) === value)
              if (pageSize) update({ query: { pageSize } })
            }}
            options={PAGE_SIZES.map((size) => ({
              value: String(size),
              label: t('query.pageSize.option', { count: size })
            }))}
            {...a11y}
          />
        )}
      </SettingRow>
      <SettingRow label={t('query.timeout.label')} hint={t('query.timeout.hint')}>
        {(a11y) => (
          <RowSelect
            value={String(query.defaultTimeoutMs)}
            onChange={(value) => update({ query: { defaultTimeoutMs: Number(value) } })}
            options={QUERY_TIMEOUTS_MS.map((ms) => ({
              value: String(ms),
              label: timeoutLabel(ms)
            }))}
            {...a11y}
          />
        )}
      </SettingRow>
      <SettingRow label={t('query.count.label')} hint={t('query.count.hint')}>
        {({ labelId, hintId }) => (
          <div className="flex items-center gap-2">
            <RadixSwitch.Root
              checked={query.countInBackground}
              onCheckedChange={(countInBackground) => update({ query: { countInBackground } })}
              aria-labelledby={`${labelId} ${switchTextId}`}
              aria-describedby={hintId}
              className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border-strong bg-surface-muted transition-colors data-[state=checked]:border-accent data-[state=checked]:bg-accent"
            >
              <RadixSwitch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-fg-muted transition-transform data-[state=checked]:translate-x-[1.125rem] data-[state=checked]:bg-accent-fg" />
            </RadixSwitch.Root>
            <span id={switchTextId} className="break-words text-fg-muted">
              {t('query.count.switch')}
            </span>
          </div>
        )}
      </SettingRow>
      <SettingRow label={t('query.copyFormat.label')} hint={t('query.copyFormat.hint')}>
        {(a11y) => (
          <RowSelect
            value={query.copyFormat}
            onChange={(value) => {
              const copyFormat = COPY_FORMATS.find((format) => format === value)
              if (copyFormat) update({ query: { copyFormat } })
            }}
            options={COPY_FORMATS.map((format) => ({
              value: format,
              label: t(`query.copyFormat.${format}`)
            }))}
            {...a11y}
          />
        )}
      </SettingRow>
      <HistoryLimitSetting settings={settings} update={update} />
    </SettingsSection>
  )
}
