import { useTranslation } from 'react-i18next'
import {
  DOWNLOAD_STEPS_MB,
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
      <SettingRow label={t('query.downloadStep.label')} hint={t('query.downloadStep.hint')}>
        {(a11y) => (
          <RowSelect
            value={String(query.downloadStepMb)}
            onChange={(value) => update({ query: { downloadStepMb: Number(value) } })}
            options={DOWNLOAD_STEPS_MB.map((size) => ({
              value: String(size),
              label: t('query.downloadStep.option', { size })
            }))}
            {...a11y}
          />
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
